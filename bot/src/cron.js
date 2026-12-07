// Tâche lancée chaque minute : mise à jour des EDT, rappels, programme du jour, barre de progression…
import { startOfDay, addDays, at, dayKey, weekday, monday, daysUntil, hm } from "./time.js";
import { courseEmbed, reminderText, dayEmbed, weekEmbed, examBlocks, examEmbed, changeEmbeds, liveContent, isKey, onDay } from "./format.js";
import { send, edit, dm, api, mentions, errText } from "./discord.js";
import { settingsOf, excluded, eventsOf, decrypt, fetchICS, upsertSource, meta } from "./db.js";
import { diff, hash } from "./ical.js";

const MIN = 60e3;
const LIVE_EVERY = 5 * MIN;

/** Tout ce que le bot doit envoyer aujourd'hui pour une config */
export function plan(cfg, allEvents, subs, now) {
  const s = settingsOf(cfg);
  const ev = allEvents.filter(e => !excluded(e, s.exclude));
  const day0 = startOfDay(now), dk = dayKey(now);
  const today = onDay(ev, day0);
  const jobs = [];
  const progAt = s.prog ? at(day0, s.prog) : at(day0, "07:00");
  if (s.prog && today.length) jobs.push({ kind: "prog", k: `p:${dk}`, at: progAt, until: progAt + 3 * 60 * MIN, list: today });
  if (s.partiels) for (const block of examBlocks(ev)) {
    const j = daysUntil(block[0].s, now);
    if ([7, 3, 1].includes(j)) jobs.push({ kind: "exam", k: `x:${block[0].s}:${j}`, at: progAt, until: progAt + 4 * 60 * MIN, block });
  }
  today.forEach((e, i) => {
    const r = i === 0 ? s.r1 : s.r2;
    if (r > 0) jobs.push({ kind: "rem", k: `r:${e.u}:${e.s}`, at: e.s - r * MIN, until: e.s, ev: e, first: i === 0, min: r });
  });
  if (s.recap && weekday(now) === 0) {
    const from = addDays(monday(now), 7), t = at(day0, "20:00");
    if (ev.some(e => e.s >= from && e.s < addDays(from, 7))) jobs.push({ kind: "recap", k: `w:${dk}`, at: t, until: t + 2 * 60 * MIN, from, ev });
  }
  if (s.events) jobs.push({ kind: "gsync", k: `g:${dk}`, at: day0, until: day0 + 24 * 60 * MIN, ev });
  for (const sub of subs) {
    const ex = (sub.exclude || "").split(",").map(x => x.trim()).filter(Boolean);
    for (const e of today) if (!excluded(e, ex)) jobs.push({ kind: "dm", k: `d:${sub.user_id}:${e.u}:${e.s}`, at: e.s - sub.delay * MIN, until: e.s, ev: e, sub });
  }
  return jobs.sort((a, b) => a.at - b.at || (a.kind === "prog" ? -1 : 1));
}

async function log(env, cfg, text, budget) {
  const s = settingsOf(cfg);
  if (s.log) await send(env, s.log, { content: `🛠️ **${cfg.label}** — ${text}`.slice(0, 1900), allowed_mentions: mentions() }, budget);
}

/* ---------- 1. Classes fournies par le déploiement (secret SEED) ---------- */
async function seed(env, budget) {
  if (!env.SEED) return;
  const h = await hash(env.SEED);
  if (await meta.get(env, "seed") === h) return;
  let all = true;
  for (const line of env.SEED.split(/\r?\n/)) {
    const i = line.lastIndexOf("|"); if (i < 0) continue;
    const name = line.slice(0, i).trim(), url = line.slice(i + 1).trim();
    if (!name || !/^(https?|webcal):\/\//i.test(url)) continue;
    if (budget.req <= 5) { all = false; break; }
    budget.req--;
    try {
      const { id } = await upsertSource(env, url, name);
      await env.DB.prepare("INSERT INTO catalog (name, source_id) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET source_id = excluded.source_id").bind(name, id).run();
      console.log("Classe ajoutée :", name);
    } catch (e) { console.log(`Classe ${name} : ${e.message}`); }
  }
  if (all) await meta.set(env, "seed", h);
}

/* ---------- 2. Mise à jour des EDT (toutes les 3h, ou 30 min si en erreur) ---------- */
async function refresh(env, now, budget) {
  const { results } = await env.DB.prepare(`SELECT * FROM sources
    WHERE (id IN (SELECT source_id FROM configs) OR id IN (SELECT source_id FROM catalog))
    AND fetched_at < CASE WHEN ok = 1 THEN ?1 ELSE ?2 END ORDER BY fetched_at LIMIT 3`).bind(now - 3 * 60 * MIN, now - 30 * MIN).all();
  for (const src of results) {
    if (budget.req <= 8) break;
    budget.req--;
    const cfgs = (await env.DB.prepare("SELECT * FROM configs WHERE source_id = ?").bind(src.id).all()).results;
    try {
      const got = await fetchICS(await decrypt(env, src.url));
      if (got.hash !== src.hash) {
        const d = diff(eventsOf(src), got.events, now);
        console.log(`${src.name || src.id} : ${d.total} changement(s)`);
        if (d.total && src.events) for (const c of cfgs) {
          if (!settingsOf(c).changes) continue;
          const r = await send(env, c.channel_id, { content: `${c.role_id ? `<@&${c.role_id}> ` : ""}📢 **L'emploi du temps a changé !**`, embeds: changeEmbeds(d).slice(0, 10), allowed_mentions: mentions(c.role_id) }, budget);
          if (!r.ok && r.status) await log(env, c, `alerte de changement non envoyée : ${errText(r)}`, budget);
        }
      }
      await env.DB.prepare("UPDATE sources SET events = ?, hash = ?, fetched_at = ?, ok = 1, error = NULL, fails = 0 WHERE id = ?").bind(JSON.stringify(got.events), got.hash, now, src.id).run();
      if (!src.ok) for (const c of cfgs) await log(env, c, "✅ l'EDT se met de nouveau à jour.", budget);
    } catch (e) {
      console.log(`${src.name || src.id} : ${e.message}`);
      await env.DB.prepare("UPDATE sources SET fetched_at = ?, ok = 0, error = ?, fails = fails + 1 WHERE id = ?").bind(now, e.message.slice(0, 200), src.id).run();
      if (src.ok) for (const c of cfgs) await log(env, c, `⚠️ impossible de mettre à jour l'EDT (${e.message}). J'utilise la dernière version connue et je réessaie toutes les 30 min.`, budget);
    }
  }
}

/* ---------- 3. Envois prévus ---------- */
async function runJob(env, cfg, s, j, now, budget) {
  const site = cfg.site || "";
  const ping = cfg.role_id ? `<@&${cfg.role_id}> ` : "";
  const row = { message_id: null, channel_id: cfg.channel_id, live: 0 };
  let r;
  switch (j.kind) {
    case "prog":
      r = await send(env, cfg.channel_id, { content: `☀️ **Programme du jour**`, embeds: [dayEmbed(j.list, now, { site, now })], allowed_mentions: mentions() }, budget);
      break;
    case "exam": {
      const m = examEmbed(j.block, now, site);
      r = await send(env, cfg.channel_id, { content: ping + m.content, embeds: [m.embed], allowed_mentions: mentions(cfg.role_id) }, budget);
      break;
    }
    case "rem":
      r = await send(env, cfg.channel_id, { content: ping + reminderText(Math.round((j.ev.s - now) / MIN) || j.min, j.first), embeds: [courseEmbed(j.ev, { now, progress: s.bar, site, footer: cfg.label })], allowed_mentions: mentions(cfg.role_id) }, budget);
      if (r.ok && s.bar) Object.assign(row, { message_id: r.data.id, live: 1, ev_uid: j.ev.u, ev_start: j.ev.s });
      break;
    case "recap":
      r = await send(env, cfg.channel_id, { content: `🗓️ **La semaine prochaine**`, embeds: [weekEmbed(j.ev, j.from, { site })], allowed_mentions: mentions() }, budget);
      break;
    case "dm": {
      r = await dm(env, j.sub.user_id, { content: reminderText(Math.round((j.ev.s - now) / MIN) || j.sub.delay, false), embeds: [courseEmbed(j.ev, { now, progress: true, site, footer: cfg.label })] }, j.sub.dm_channel, budget);
      if (r.dmChannel && r.dmChannel !== j.sub.dm_channel) await env.DB.prepare("UPDATE subs SET dm_channel = ? WHERE user_id = ? AND config_id = ?").bind(r.dmChannel, j.sub.user_id, cfg.id).run();
      if (r.ok && s.bar) Object.assign(row, { channel_id: r.dmChannel, message_id: r.data.id, live: 1, ev_uid: j.ev.u, ev_start: j.ev.s });
      if (!r.ok && r.status === 403) { await env.DB.prepare("DELETE FROM subs WHERE user_id = ? AND config_id = ?").bind(j.sub.user_id, cfg.id).run(); r = { ok: true }; }
      break;
    }
    case "gsync":
      r = await syncEvents(env, cfg, j.ev, now, budget);
      if (r === "later") return false;
      break;
  }
  if (r && !r.ok) {
    if (r.status === 0 || r.status === 429) return false; // plus de budget : on réessaie à la minute suivante
    await log(env, cfg, `message « ${j.kind} » non envoyé : ${errText(r)}`, budget);
  }
  await env.DB.prepare("INSERT OR IGNORE INTO sent (config_id, k, at, channel_id, message_id, ev_uid, ev_start, live, last_edit) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(cfg.id, j.k, j.at, row.channel_id, row.message_id, row.ev_uid || null, row.ev_start || null, row.live, now).run();
  return true;
}

/** Événements Discord pour les partiels et soutenances des 30 prochains jours */
async function syncEvents(env, cfg, ev, now, budget) {
  const known = new Set((await env.DB.prepare("SELECT ev_key FROM gevents WHERE config_id = ?").bind(cfg.id).all()).results.map(r => r.ev_key));
  const todo = ev.filter(e => isKey(e) && e.s > now + 10 * MIN && e.s < now + 30 * 864e5 && !known.has(`${e.u}:${e.s}`));
  for (const e of todo.slice(0, 4)) {
    const r = await api(env, "POST", `/guilds/${cfg.guild_id}/scheduled-events`, {
      name: e.t.slice(0, 100), privacy_level: 2, entity_type: 3,
      scheduled_start_time: new Date(e.s).toISOString(), scheduled_end_time: new Date(Math.max(e.e, e.s + MIN)).toISOString(),
      entity_metadata: { location: (e.l || "Salle non précisée").slice(0, 100) },
      description: [`${cfg.label} · ${hm(e.s)}–${hm(e.e)}`, e.p && `Intervenant : ${e.p}`, e.n].filter(Boolean).join("\n").slice(0, 1000),
    }, budget);
    if (r.status === 0 || r.status === 429) return "later";
    if (!r.ok) return r; // pas la permission « Gérer les événements » : on note et on arrête pour aujourd'hui
    await env.DB.prepare("INSERT OR IGNORE INTO gevents (config_id, ev_key, event_id) VALUES (?, ?, ?)").bind(cfg.id, `${e.u}:${e.s}`, r.data.id).run();
  }
  return todo.length > 4 ? "later" : { ok: true };
}

/* ---------- 4. Barre de progression des rappels déjà envoyés ---------- */
async function updateLive(env, cfgs, eventsBySource, now, budget) {
  const { results } = await env.DB.prepare("SELECT * FROM sent WHERE live = 1").all();
  const done = [];
  for (const m of results) {
    const cfg = cfgs.get(m.config_id);
    const evs = cfg ? eventsBySource.get(cfg.source_id) || [] : [];
    const e = evs.find(x => x.u && x.u === m.ev_uid && x.s === m.ev_start) || evs.find(x => x.s === m.ev_start && (!m.ev_uid || x.u === m.ev_uid));
    if (!cfg || !e || now > e.e + 60 * MIN) { done.push(env.DB.prepare("UPDATE sent SET live = 0 WHERE config_id = ? AND k = ?").bind(m.config_id, m.k)); continue; }
    if (now < e.s) continue;
    const ended = now >= e.e;
    if (!ended && m.last_edit >= e.s && now - m.last_edit < LIVE_EVERY) continue;
    if (budget.req <= 1) break;
    const r = await edit(env, m.channel_id, m.message_id, {
      content: liveContent(e, now),
      embeds: [courseEmbed(e, { now, progress: true, site: cfg.site || "", footer: cfg.label })], allowed_mentions: mentions(),
    }, budget);
    if (r.status === 0 || r.status === 429) break;
    const stop = ended || r.status === 404 || r.status === 403;
    done.push(env.DB.prepare("UPDATE sent SET last_edit = ?, live = ? WHERE config_id = ? AND k = ?").bind(now, stop ? 0 : 1, m.config_id, m.k));
  }
  if (done.length) await env.DB.batch(done);
}

/* ---------- Boucle principale ---------- */
export async function tick(env, now = Date.now()) {
  const budget = { req: 45 }; // limite Cloudflare gratuite : 50 sous-requêtes par lancement
  if (!env.ENC_KEY || !env.DISCORD_TOKEN) { console.log("Secrets pas encore installés"); return { due: 0, left: budget.req }; }
  try { await seed(env, budget); } catch (e) { console.log("Classes (SEED) :", e.message); }
  await refresh(env, now, budget);

  const [cfgRows, srcRows, subRows, sentRows, cat] = (await env.DB.batch([
    env.DB.prepare("SELECT * FROM configs"),
    env.DB.prepare("SELECT id, events FROM sources WHERE id IN (SELECT source_id FROM configs)"),
    env.DB.prepare("SELECT * FROM subs"),
    env.DB.prepare("SELECT config_id, k FROM sent WHERE at > ?").bind(now - 26 * 60 * MIN),
    env.DB.prepare("SELECT source_id, site FROM catalog"),
  ])).map(r => r.results);
  const eventsBySource = new Map(srcRows.map(s => [s.id, eventsOf(s)]));
  const sites = new Map(cat.filter(c => c.site).map(c => [c.source_id, c.site]));
  const cfgs = new Map(cfgRows.map(c => [c.id, { ...c, site: sites.get(c.source_id) || "" }]));
  const sent = new Set(sentRows.map(r => `${r.config_id}|${r.k}`));

  const due = [];
  for (const cfg of cfgs.values()) {
    const jobs = plan(cfg, eventsBySource.get(cfg.source_id) || [], subRows.filter(s => s.config_id === cfg.id), now);
    for (const j of jobs) if (j.at <= now && now <= j.until && !sent.has(`${cfg.id}|${j.k}`)) due.push({ cfg, j });
  }
  due.sort((a, b) => a.j.at - b.j.at);
  for (const { cfg, j } of due) {
    if (budget.req <= 2) break;
    await runJob(env, cfg, settingsOf(cfg), j, now, budget);
  }
  await updateLive(env, cfgs, eventsBySource, now, budget);

  // ménage une fois par jour
  const dk = dayKey(now);
  if (await meta.get(env, "cleanup") !== dk) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sent WHERE at < ? AND live = 0").bind(now - 40 * 864e5),
      env.DB.prepare("DELETE FROM drafts WHERE at < ?").bind(now - 864e5),
      env.DB.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES ('cleanup', ?)").bind(dk),
    ]);
  }
  return { due: due.length, left: budget.req };
}
