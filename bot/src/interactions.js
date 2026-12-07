// Commandes slash, menus et fenêtres du bot
import { T, EPHEMERAL, json, send, dm, followup, mentions, errText } from "./discord.js";
import { startOfDay, addDays, monday, weekday, at, hm, ts, dayLabel, cap } from "./time.js";
import { courseEmbed, dayEmbed, weekEmbed, examBlocks, examEmbed, freeRooms, CAMPUS, onDay } from "./format.js";
import { DEFAULTS, settingsOf, excluded, eventsOf, encrypt, decrypt, mask, upsertSource, getConfigs, getConfig, getSource, getCatalog, saveSettings, deleteConfig, getDraft, putDraft } from "./db.js";
import { plan } from "./cron.js";

const MANAGE = 1n << 5n, ADMIN = 1n << 3n;
const canManage = i => { const p = BigInt(i.member?.permissions || "0"); return (p & MANAGE) === MANAGE || (p & ADMIN) === ADMIN; };
const userOf = i => i.member?.user?.id || i.user?.id;
const reply = (data, eph = true) => json({ type: T.MESSAGE, data: { allowed_mentions: mentions(), ...data, flags: eph ? EPHEMERAL : 0 } });
const update = data => json({ type: T.UPDATE, data: { allowed_mentions: mentions(), ...data } });
const opt = (i, name) => (i.data.options || []).flatMap(o => o.type === 1 ? (o.options || []) : [o]).find(o => o.name === name)?.value;
const modalValues = i => Object.fromEntries((i.data.components || []).flatMap(r => r.components || [r.component]).filter(Boolean).map(c => [c.custom_id, (c.value ?? "").trim()]));
const NOT_SET = "Le bot n'est pas encore configuré sur ce serveur : un admin doit lancer **/setup**.";

/** La config à utiliser pour une commande d'élève */
async function pickConfig(env, i) {
  const list = await getConfigs(env, i.guild_id);
  if (!list.length) return { list };
  const want = opt(i, "classe");
  const cfg = (want && list.find(c => String(c.id) === String(want) || c.label?.toLowerCase() === String(want).toLowerCase()))
    || list.find(c => c.channel_id === i.channel_id) || list[0];
  const src = await getSource(env, cfg.source_id);
  const cat = await env.DB.prepare("SELECT site FROM catalog WHERE source_id = ? AND site IS NOT NULL").bind(cfg.source_id).first();
  const s = settingsOf(cfg);
  return { list, cfg, src, site: cat?.site || "", events: eventsOf(src).filter(e => !excluded(e, s.exclude)) };
}
const labelIf = (p, t) => p.list.length > 1 ? `${t} · ${p.cfg.label}` : t;

/* =====================  /setup  ===================== */
function setupPanel(d, catalog, note = "") {
  const ready = d.cls && d.chan && (d.cls !== "custom" || d.url);
  const clsName = d.cls === "custom" ? `🔗 ${d.name || "Mon EDT"} (${d.masked})` : d.cls?.slice(4);
  return {
    content: [
      "## ⚙️ Configuration du bot EDT",
      "Choisis **la classe** (ou colle ton propre lien iCal), **le rôle à ping** pour les rappels, et **le salon** où le bot écrira.",
      "",
      `📚 Classe : ${clsName ? `**${clsName}**` : "*à choisir*"}`,
      `🔔 Rôle : ${d.role ? `<@&${d.role}>` : "*aucun ping*"}`,
      `💬 Salon : ${d.chan ? `<#${d.chan}>` : "*à choisir*"}`,
      note && `\n${note}`,
    ].filter(x => x !== "" || true).join("\n"),
    components: [
      { type: 1, components: [{ type: 3, custom_id: "su:class", placeholder: "Choisis la classe", options: [
        ...catalog.slice(0, 24).map(c => ({ label: c.name, value: "cat:" + c.name, emoji: { name: "📚" }, default: d.cls === "cat:" + c.name })),
        { label: "Mon propre lien iCal", value: "custom", emoji: { name: "🔗" }, description: d.masked || "Colle le lien iCal de ta classe", default: d.cls === "custom" },
      ] }] },
      { type: 1, components: [{ type: 6, custom_id: "su:role", placeholder: "Rôle à ping pour les rappels (optionnel)", min_values: 0, max_values: 1, ...(d.role ? { default_values: [{ id: d.role, type: "role" }] } : {}) }] },
      { type: 1, components: [{ type: 8, custom_id: "su:chan", placeholder: "Salon où le bot écrit", channel_types: [0, 5], min_values: 1, max_values: 1, ...(d.chan ? { default_values: [{ id: d.chan, type: "channel" }] } : {}) }] },
      { type: 1, components: [
        { type: 2, style: 3, custom_id: "su:ok", label: "Valider", emoji: { name: "✅" }, disabled: !ready },
        { type: 2, style: 2, custom_id: "su:cancel", label: "Annuler" }] },
    ],
  };
}
const icalModal = d => ({ type: T.MODAL, data: { custom_id: "su:modal", title: "Ton lien iCal", components: [
  { type: 1, components: [{ type: 4, custom_id: "url", label: "Lien iCal (intranet, Google Agenda…)", style: 1, required: true, max_length: 2000, placeholder: "https://…" }] },
  { type: 1, components: [{ type: 4, custom_id: "name", label: "Nom affiché", style: 1, required: false, max_length: 60, placeholder: "Ex : GBS2 groupe A", value: d.name || undefined }] },
] } });

async function finishSetup(env, i, d) {
  const out = (note, done = false) => followup(env, i.token, done ? { content: note, components: [], allowed_mentions: mentions() } : { ...setupPanel(d, d._cat || [], note), allowed_mentions: mentions() });
  let sourceId, label, site = "";
  if (d.cls === "custom") {
    try { const r = await upsertSource(env, await decrypt(env, d.url), d.name); sourceId = r.id; label = d.name || "Mon EDT"; }
    catch (e) { return out(`❌ Ce lien ne marche pas : ${e.message}. Vérifie-le et recolle-le.`); }
  } else {
    const c = await env.DB.prepare("SELECT * FROM catalog WHERE name = ?").bind(d.cls.slice(4)).first();
    if (!c) return out("❌ Cette classe n'existe plus, choisis-en une autre.");
    sourceId = c.source_id; label = c.name; site = c.site || "";
  }
  const existing = await env.DB.prepare("SELECT id FROM configs WHERE guild_id = ? AND source_id = ? AND channel_id = ?").bind(i.guild_id, sourceId, d.chan).first();
  const src = await getSource(env, sourceId);
  const now = Date.now(), evs = eventsOf(src);
  const next = evs.find(e => e.e > now);
  const r = await send(env, d.chan, {
    content: `👋 **${label}** — je posterai ici le programme du jour${d.role ? `, les rappels (avec <@&${d.role}>)` : ", les rappels"}, les partiels et les changements d'EDT.\nTape **/edt** ou **/prochain** pour voir l'emploi du temps.`,
    embeds: next ? [courseEmbed(next, { now, progress: true, site, footer: `${label} · ${next.s > now ? "prochain cours" : "en cours"}` })] : [],
    allowed_mentions: mentions(),
  });
  if (!r.ok) return out(`❌ Je ne peux pas écrire dans <#${d.chan}> : ${errText(r)}.`);
  if (existing) await env.DB.prepare("UPDATE configs SET role_id = ?, label = ? WHERE id = ?").bind(d.role || null, label, existing.id).run();
  else await env.DB.prepare("INSERT INTO configs (guild_id, label, source_id, channel_id, role_id, settings, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(i.guild_id, label, sourceId, d.chan, d.role || null, JSON.stringify({}), userOf(i), now).run();
  await env.DB.prepare("DELETE FROM drafts WHERE id = ?").bind(`${i.guild_id}:${userOf(i)}`).run();
  return out([
    `✅ **C'est prêt !** ${label} → <#${d.chan}>${d.role ? ` · ping <@&${d.role}>` : ""} (${evs.length} cours chargés)`,
    "", "Par défaut : programme du jour à 7h, rappel 1h avant le premier cours puis 15 min avant les suivants, barre de progression, compte à rebours des partiels, récap du dimanche soir et alertes de changement.",
    "Tout se règle avec **/config**. Tu peux relancer **/setup** pour ajouter une autre classe dans un autre salon.",
  ].join("\n"), true);
}

/* =====================  /config  ===================== */
const TOGGLES = [["bar", "Barre de progression", "📊"], ["recap", "Récap du dimanche", "🗓️"], ["partiels", "Partiels J-7/3/1", "📚"], ["events", "Événements Discord", "📅"], ["changes", "Alertes de changement", "📢"]];
function configPanel(c, list, note = "") {
  const s = settingsOf(c);
  const min = n => n ? `${n} min avant` : "désactivé";
  return {
    content: [
      `## ⚙️ ${c.label}`,
      `💬 <#${c.channel_id}> · ${c.role_id ? `🔔 <@&${c.role_id}>` : "🔕 pas de ping"}`,
      `⏰ Rappels : premier cours **${min(s.r1)}** · cours suivants **${min(s.r2)}**`,
      `☀️ Programme du jour : **${s.prog || "désactivé"}**`,
      `🚫 Cours ignorés : ${s.exclude.length ? s.exclude.map(x => `\`${x}\``).join(", ") : "aucun"}`,
      `🛠️ Salon de logs : ${s.log ? `<#${s.log}>` : "aucun"}`,
      note && `\n${note}`,
    ].filter(Boolean).join("\n"),
    components: [
      ...(list.length > 1 ? [{ type: 1, components: [{ type: 3, custom_id: "cf:pick", placeholder: "Autre classe", options: list.slice(0, 25).map(x => ({ label: x.label || `Config ${x.id}`, value: String(x.id), description: `n°${x.id}`, default: x.id === c.id })) }] }] : []),
      { type: 1, components: TOGGLES.map(([k, label, emoji]) => ({ type: 2, style: s[k] ? 3 : 2, custom_id: `cf:t:${k}:${c.id}`, label, emoji: { name: s[k] ? "✅" : emoji } })) },
      { type: 1, components: [
        { type: 2, style: 1, custom_id: `cf:times:${c.id}`, label: "Horaires & cours ignorés", emoji: { name: "⏰" } },
        { type: 2, style: 2, custom_id: `cf:where:${c.id}`, label: "Salon & rôle", emoji: { name: "💬" } },
        { type: 2, style: 2, custom_id: `cf:test:${c.id}`, label: "Tester", emoji: { name: "🧪" } },
        { type: 2, style: 4, custom_id: `cf:del:${c.id}`, label: "Supprimer", emoji: { name: "🗑️" } }] },
      { type: 1, components: [{ type: 8, custom_id: `cf:log:${c.id}`, placeholder: "Salon de logs (le bot y signale ses erreurs) — optionnel", channel_types: [0], min_values: 0, max_values: 1, ...(s.log ? { default_values: [{ id: s.log, type: "channel" }] } : {}) }] },
    ],
  };
}
const wherePanel = (c, note = "") => ({
  content: `## 💬 ${c.label} — salon & rôle\nLe bot écrit dans <#${c.channel_id}> et ${c.role_id ? `ping <@&${c.role_id}>` : "ne ping personne"}.${note ? `\n\n${note}` : ""}`,
  components: [
    { type: 1, components: [{ type: 8, custom_id: `cf:chan:${c.id}`, placeholder: "Salon", channel_types: [0, 5], min_values: 1, max_values: 1, default_values: [{ id: c.channel_id, type: "channel" }] }] },
    { type: 1, components: [{ type: 6, custom_id: `cf:role:${c.id}`, placeholder: "Rôle à ping (vide = aucun)", min_values: 0, max_values: 1, ...(c.role_id ? { default_values: [{ id: c.role_id, type: "role" }] } : {}) }] },
    { type: 1, components: [{ type: 2, style: 2, custom_id: `cf:back:${c.id}`, label: "Retour", emoji: { name: "↩️" } }] },
  ],
});
const timesModal = c => {
  const s = settingsOf(c);
  const input = (id, label, value, placeholder, max = 10) => ({ type: 1, components: [{ type: 4, custom_id: id, label, style: 1, required: false, max_length: max, value: String(value ?? ""), placeholder }] });
  return { type: T.MODAL, data: { custom_id: `cf:modal:${c.id}`, title: "Horaires & cours ignorés", components: [
    input("r1", "Rappel du 1er cours (minutes avant, 0 = off)", s.r1, "60"),
    input("r2", "Rappel des cours suivants (minutes avant, 0 = off)", s.r2, "15"),
    input("prog", "Programme du jour (heure, vide = off)", s.prog, "07:00"),
    input("exclude", "Cours à ignorer (mots-clés, séparés par des virgules)", s.exclude.join(", "), "japonais, espagnol", 300),
  ] } };
};
function parseTimes(v, s) {
  const num = x => { if (x === "") return 0; const n = parseInt(x, 10); if (isNaN(n) || n < 0 || n > 600) throw new Error(`« ${x} » n'est pas un nombre de minutes valide (0 à 600)`); return n; };
  let prog = "";
  if (v.prog && !/^(off|non|aucun)$/i.test(v.prog)) {
    const m = v.prog.match(/^(\d{1,2})\s*[h:]?\s*(\d{2})?$/i);
    if (!m || +m[1] > 23 || +(m[2] || 0) > 59) throw new Error(`« ${v.prog} » n'est pas une heure valide (ex : 7h, 07:30)`);
    prog = `${m[1].padStart(2, "0")}:${m[2] || "00"}`;
  }
  return { ...s, r1: num(v.r1), r2: num(v.r2), prog, exclude: (v.exclude || "").split(",").map(x => x.trim()).filter(Boolean).slice(0, 20) };
}
async function testConfig(env, i, c) {
  const src = await getSource(env, c.source_id), now = Date.now(), s = settingsOf(c);
  const e = eventsOf(src).filter(x => !excluded(x, s.exclude)).find(x => x.e > now);
  const r = await send(env, c.channel_id, {
    content: `🧪 **Test** — voici à quoi ressemble un rappel${c.role_id ? ` (le vrai pingera <@&${c.role_id}>)` : ""} :`,
    embeds: e ? [courseEmbed(e, { now, progress: s.bar, footer: c.label })] : [{ description: "Aucun cours à venir dans cet EDT." }],
    allowed_mentions: mentions(),
  });
  const list = await getConfigs(env, i.guild_id);
  await followup(env, i.token, { ...configPanel(c, list, r.ok ? `✅ Message de test envoyé dans <#${c.channel_id}>.` : `❌ Échec : ${errText(r)}.`), allowed_mentions: mentions() });
}

/* =====================  commandes des élèves  ===================== */
async function cmdEdt(env, i) {
  const p = await pickConfig(env, i); if (!p.cfg) return reply({ content: NOT_SET });
  const now = Date.now(), q = opt(i, "quand") || "today";
  if (q === "week" || q === "next") {
    let from = monday(now); if (weekday(now) % 6 === 0 || q === "next") from = addDays(from, 7);
    if (q === "next" && weekday(now) % 6 === 0) from = addDays(from, 7);
    return reply({ embeds: [weekEmbed(p.events, from, { site: p.site, title: labelIf(p, `Semaine du ${dayLabel(from)}`) })] });
  }
  const day = q === "tomorrow" ? addDays(startOfDay(now), 1) : startOfDay(now);
  const e = dayEmbed(onDay(p.events, day), day, { site: p.site, now });
  if (e.title) e.title = labelIf(p, e.title);
  return reply({ embeds: [e] });
}
async function cmdProchain(env, i) {
  const p = await pickConfig(env, i); if (!p.cfg) return reply({ content: NOT_SET });
  const now = Date.now();
  const cur = p.events.find(e => e.s <= now && e.e > now), next = p.events.find(e => e.s > now);
  const e = cur || next;
  if (!e) return reply({ content: "Aucun cours à venir 🎉" });
  const embeds = [courseEmbed(e, { now, progress: true, site: p.site, footer: p.cfg.label })];
  if (cur && next && startOfDay(next.s) === startOfDay(now)) embeds.push({ color: 0x6b7280, description: `⏭️ Ensuite : **${next.t}** à ${hm(next.s)}${next.l ? ` · ${next.l}` : ""}` });
  return reply({ content: cur ? "🟢 **En cours**" : `⏭️ **Prochain cours** ${ts(e.s)} (${dayLabel(e.s)})`, embeds });
}
async function cmdPartiels(env, i) {
  const p = await pickConfig(env, i); if (!p.cfg) return reply({ content: NOT_SET });
  const now = Date.now();
  const blocks = examBlocks(p.events).filter(b => b[b.length - 1].e > now).slice(0, 3);
  if (!blocks.length) return reply({ content: "Aucun partiel prévu dans l'EDT 🎉" });
  const m = blocks.map(b => examEmbed(b, now, p.site));
  return reply({ content: m[0].content, embeds: m.map(x => x.embed) });
}
async function cmdSalles(env, i) {
  const now = Date.now();
  let t = now;
  const h = opt(i, "heure");
  if (h) {
    const m = String(h).match(/^(\d{1,2})\s*[h:]?\s*(\d{2})?$/i);
    if (!m || +m[1] > 23) return reply({ content: "Heure invalide : écris par exemple `14h` ou `14:30`." });
    t = at(startOfDay(now), `${m[1]}:${m[2] || "00"}`);
  }
  const { results } = await env.DB.prepare("SELECT events FROM sources WHERE id IN (SELECT source_id FROM catalog) OR id IN (SELECT source_id FROM configs WHERE guild_id = ?)").bind(i.guild_id).all();
  const events = results.flatMap(eventsOf);
  const free = freeRooms(events, t);
  if (!free.length) return reply({ content: "Je ne connais aucune salle libre à ce moment-là." });
  const groups = {};
  for (const f of free) (groups[f.c] ||= []).push(`\`${f.r}\` ${f.next ? `jusqu'à ${hm(f.next)}` : "toute la journée"}`);
  const desc = Object.entries(groups).map(([c, l]) => `**${CAMPUS[c].sq} ${CAMPUS[c].name}**\n${l.join("\n")}`).join("\n\n");
  return reply({ embeds: [{ color: 0x3ddc84, title: `🚪 Salles libres ${h ? `à ${hm(t)}` : "maintenant"}`, description: desc.slice(0, 4000), footer: { text: `D'après les EDT de ${results.length} classe(s) connues du bot : une salle peut être prise par une autre classe.` } }] });
}
async function cmdRappel(env, i, ctx) {
  const p = await pickConfig(env, i); if (!p.cfg) return reply({ content: NOT_SET });
  const user = userOf(i), delay = opt(i, "delai"), ex = opt(i, "exclure") || "";
  if (!delay) {
    await env.DB.prepare("DELETE FROM subs WHERE user_id = ? AND config_id = ?").bind(user, p.cfg.id).run();
    return reply({ content: `🔕 Tu ne recevras plus de rappels en privé pour **${p.cfg.label}**.` });
  }
  await env.DB.prepare("INSERT INTO subs (user_id, config_id, delay, exclude) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, config_id) DO UPDATE SET delay = excluded.delay, exclude = excluded.exclude").bind(user, p.cfg.id, delay, ex).run();
  ctx.waitUntil((async () => {
    const r = await dm(env, user, { content: `✅ Tu recevras un rappel **${delay} min** avant chaque cours de **${p.cfg.label}**${ex ? ` (sauf : ${ex})` : ""}.\nPour arrêter : \`/me-rappeler delai:0\` sur le serveur.` });
    if (r.dmChannel) await env.DB.prepare("UPDATE subs SET dm_channel = ? WHERE user_id = ? AND config_id = ?").bind(r.dmChannel, user, p.cfg.id).run();
    await followup(env, i.token, { content: r.ok ? `✅ C'est noté : rappel **${delay} min** avant chaque cours, en message privé. Je viens de t'envoyer un message de confirmation.` : "⚠️ C'est noté, mais je n'arrive pas à t'écrire en privé. Active « Messages privés » pour ce serveur (clic droit sur le serveur → Paramètres de confidentialité)." });
  })());
  return json({ type: T.DEFER, data: { flags: EPHEMERAL } });
}
async function cmdStatut(env, i) {
  const list = await getConfigs(env, i.guild_id);
  if (!list.length) return reply({ content: NOT_SET });
  const now = Date.now();
  const embeds = [];
  for (const c of list.slice(0, 10)) {
    const src = await getSource(env, c.source_id);
    const subs = (await env.DB.prepare("SELECT * FROM subs WHERE config_id = ?").bind(c.id).all()).results;
    const jobs = plan(c, eventsOf(src), [], now).filter(j => j.at > now && j.kind !== "gsync").slice(0, 5);
    const names = { prog: "☀️ Programme du jour", exam: "📚 Partiels", rem: "⏰ Rappel", recap: "🗓️ Récap" };
    embeds.push({
      color: src?.ok ? 0x00d4a6 : 0xff5c7a, title: c.label,
      description: [
        `💬 <#${c.channel_id}> · ${c.role_id ? `<@&${c.role_id}>` : "pas de ping"} · ${subs.length} élève(s) en rappels privés`,
        `🔄 EDT mis à jour ${src?.fetched_at ? ts(src.fetched_at) : "jamais"} · ${eventsOf(src).length} cours${src?.ok ? "" : `\n⚠️ Dernière erreur : ${src?.error}`}`,
        "", "**Prochains envois aujourd'hui**",
        jobs.length ? jobs.map(j => `${hm(j.at)} · ${names[j.kind] || j.kind}${j.ev ? ` — ${j.ev.t}` : ""}`).join("\n") : "*Rien d'autre aujourd'hui*",
      ].join("\n"),
    });
  }
  return reply({ embeds });
}
const AIDE = [
  "## 📅 Bot EDT", "",
  "**Pour tout le monde**",
  "`/edt` — l'emploi du temps (aujourd'hui, demain, la semaine)",
  "`/prochain` — le cours en cours (avec la barre de progression) ou le prochain",
  "`/partiels` — les prochains partiels",
  "`/salles-libres` — les salles libres maintenant ou à une heure donnée",
  "`/me-rappeler` — des rappels en message privé, avec ton propre délai et tes cours à ignorer", "",
  "**Pour les admins** (permission « Gérer le serveur »)",
  "`/setup` — choisir la classe (ou un lien iCal), le rôle à ping et le salon",
  "`/config` — horaires des rappels, programme du jour, barre de progression, logs…",
  "`/statut` — dernière mise à jour de l'EDT et prochains envois",
].join("\n");

/* =====================  /admin-classe  ===================== */
async function cmdAdmin(env, i, ctx) {
  if (!env.OWNER_ID || userOf(i) !== env.OWNER_ID) return reply({ content: "Réservé au propriétaire du bot." });
  const sub = i.data.options?.[0]?.name;
  if (sub === "liste") {
    const cat = await getCatalog(env);
    return reply({ content: cat.length ? cat.map(c => `• **${c.name}** — ${c.ok ? "✅" : "⚠️"} mis à jour ${c.fetched_at ? ts(c.fetched_at) : "jamais"}${c.site ? ` · [page](${c.site})` : ""}`).join("\n") : "Aucune classe pour l'instant." });
  }
  const nom = String(opt(i, "nom") || "").trim();
  if (sub === "retirer") {
    const r = await env.DB.prepare("DELETE FROM catalog WHERE name = ?").bind(nom).run();
    return reply({ content: r.meta.changes ? `🗑️ **${nom}** n'est plus proposée dans /setup (les serveurs qui l'utilisent continuent de fonctionner).` : `Aucune classe « ${nom} ».` });
  }
  ctx.waitUntil((async () => {
    try {
      const { id, count } = await upsertSource(env, String(opt(i, "lien")), nom);
      await env.DB.prepare("INSERT INTO catalog (name, source_id, site) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET source_id = excluded.source_id, site = COALESCE(excluded.site, catalog.site)").bind(nom, id, opt(i, "site") || null).run();
      await followup(env, i.token, { content: `✅ **${nom}** ajoutée (${count} cours). Elle apparaît maintenant dans /setup.` });
    } catch (e) { await followup(env, i.token, { content: `❌ Lien refusé : ${e.message}` }); }
  })());
  return json({ type: T.DEFER, data: { flags: EPHEMERAL } });
}

/* =====================  routeur  ===================== */
export async function handle(env, i, ctx) {
  if (i.type === 1) return json({ type: T.PONG });
  if (!i.guild_id) return reply({ content: "Utilise le bot depuis un serveur." });

  if (i.type === 4) { // autocomplétion de « classe »
    const q = String((i.data.options || []).flatMap(o => o.type === 1 ? o.options || [] : [o]).find(o => o.focused)?.value || "").toLowerCase();
    const list = await getConfigs(env, i.guild_id);
    return json({ type: T.AUTOCOMPLETE, data: { choices: list.filter(c => (c.label || "").toLowerCase().includes(q)).slice(0, 25).map(c => ({ name: (c.label || `Config ${c.id}`).slice(0, 100), value: String(c.id) })) } });
  }

  if (i.type === 2) {
    switch (i.data.name) {
      case "setup": {
        if (!canManage(i)) return reply({ content: "Il faut la permission « Gérer le serveur »." });
        const d = await getDraft(env, `${i.guild_id}:${userOf(i)}`);
        return reply(setupPanel(d, await getCatalog(env)));
      }
      case "config": {
        if (!canManage(i)) return reply({ content: "Il faut la permission « Gérer le serveur »." });
        const list = await getConfigs(env, i.guild_id);
        if (!list.length) return reply({ content: NOT_SET });
        return reply(configPanel(list.find(c => c.channel_id === i.channel_id) || list[0], list));
      }
      case "edt": return cmdEdt(env, i);
      case "prochain": return cmdProchain(env, i);
      case "partiels": return cmdPartiels(env, i);
      case "salles-libres": return cmdSalles(env, i);
      case "me-rappeler": return cmdRappel(env, i, ctx);
      case "statut": return cmdStatut(env, i);
      case "aide": return reply({ content: AIDE });
      case "admin-classe": return cmdAdmin(env, i, ctx);
    }
    return reply({ content: "Commande inconnue." });
  }

  // menus, boutons et fenêtres : réservés aux admins
  if (!canManage(i)) return reply({ content: "Il faut la permission « Gérer le serveur »." });
  const id = i.data.custom_id || "";
  const values = i.data.values || [];

  if (id.startsWith("su:")) {
    const draftId = `${i.guild_id}:${userOf(i)}`;
    const d = await getDraft(env, draftId);
    const catalog = await getCatalog(env);
    if (id === "su:class") {
      if (values[0] === "custom") return json(icalModal(d));
      d.cls = values[0];
    } else if (id === "su:role") d.role = values[0] || null;
    else if (id === "su:chan") d.chan = values[0];
    else if (id === "su:modal") {
      const v = modalValues(i);
      if (!/^(https?|webcal):\/\/\S+$/i.test(v.url || "")) { await putDraft(env, draftId, d); return update(setupPanel(d, catalog, "❌ Ce n'est pas un lien valide : il doit commencer par `https://` (ou `webcal://`).")); }
      Object.assign(d, { cls: "custom", url: await encrypt(env, v.url), masked: mask(v.url), name: v.name || "" });
    } else if (id === "su:cancel") {
      await env.DB.prepare("DELETE FROM drafts WHERE id = ?").bind(draftId).run();
      return update({ content: "Configuration annulée.", components: [] });
    } else if (id === "su:ok") {
      d._cat = catalog;
      ctx.waitUntil(finishSetup(env, i, d));
      return json({ type: T.DEFER_UPDATE });
    }
    await putDraft(env, draftId, d);
    return update(setupPanel(d, catalog));
  }

  if (id.startsWith("cf:")) {
    const parts = id.split(":");
    const cid = id === "cf:pick" ? values[0] : parts[parts.length - 1];
    const c = await getConfig(env, cid);
    if (!c || c.guild_id !== i.guild_id) return update({ content: "Cette configuration n'existe plus.", components: [] });
    const list = await getConfigs(env, i.guild_id);
    const s = settingsOf(c);
    switch (parts[1]) {
      case "pick": case "back": return update(configPanel(c, list));
      case "t": s[parts[2]] = !s[parts[2]]; await saveSettings(env, c.id, s); c.settings = s; return update(configPanel(c, list, `${s[parts[2]] ? "✅ Activé" : "⬜ Désactivé"} : ${TOGGLES.find(t => t[0] === parts[2])?.[1]}`));
      case "log": s.log = values[0] || ""; await saveSettings(env, c.id, s); c.settings = s; return update(configPanel(c, list, s.log ? `🛠️ Les erreurs seront signalées dans <#${s.log}>.` : "Salon de logs retiré."));
      case "times": return json(timesModal(c));
      case "modal": {
        try { const ns = parseTimes(modalValues(i), s); await saveSettings(env, c.id, ns); c.settings = ns; return update(configPanel(c, list, "✅ Enregistré.")); }
        catch (e) { return update(configPanel(c, list, `❌ ${e.message}`)); }
      }
      case "where": return update(wherePanel(c));
      case "chan": await env.DB.prepare("UPDATE configs SET channel_id = ? WHERE id = ?").bind(values[0], c.id).run(); c.channel_id = values[0]; return update(wherePanel(c, "✅ Salon changé. Pense à cliquer sur **Tester** pour vérifier que le bot peut y écrire."));
      case "role": await env.DB.prepare("UPDATE configs SET role_id = ? WHERE id = ?").bind(values[0] || null, c.id).run(); c.role_id = values[0] || null; return update(wherePanel(c, "✅ Rôle enregistré."));
      case "test": ctx.waitUntil(testConfig(env, i, c)); return json({ type: T.DEFER_UPDATE });
      case "del": return update({ content: `Supprimer **${c.label}** → <#${c.channel_id}> ? Le bot n'y enverra plus rien.`, components: [{ type: 1, components: [
        { type: 2, style: 4, custom_id: `cf:delok:${c.id}`, label: "Oui, supprimer" }, { type: 2, style: 2, custom_id: `cf:back:${c.id}`, label: "Annuler" }] }] });
      case "delok": await deleteConfig(env, c.id); return update({ content: `🗑️ **${c.label}** supprimé. Relance **/setup** pour en créer un nouveau.`, components: [] });
    }
  }
  return reply({ content: "Action inconnue." });
}
