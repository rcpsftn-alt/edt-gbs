// Messages et embeds Discord
import { hm, dayLabel, dayShort, cap, ts, sameDay, daysUntil, addDays, monday, weekday, startOfDay } from "./time.js";

/** Cours qui commencent ce jour-là (comparaison numérique : bien plus rapide que de formater chaque date) */
export function onDay(events, day) { const a = startOfDay(day), b = addDays(a, 1); return events.filter(e => e.s >= a && e.s < b); }

export const CAMPUS = {
  A: { name: "Campus des quais", color: 0x3d8bff, sq: "🟦", maps: "https://www.google.com/maps/search/?api=1&query=Gaming+Campus+Hangar+16+Quai+de+Bacalan+33300+Bordeaux" },
  B: { name: "Campus Lucien Faure", color: 0xff8c1a, sq: "🟧", maps: "https://www.google.com/maps/search/?api=1&query=Rue+Lucien+Faure+33300+Bordeaux" },
  X: { name: "Salle non précisée", color: 0x6b7280, sq: "⬜", maps: "" },
};
export const campusOf = l => /(^|\W)(H\d|Amphi)/i.test(l || "") ? "A" : /(^|\D)1\d\d(\D|$)/.test(l || "") ? "B" : "X";
const campusLink = l => { const c = CAMPUS[campusOf(l)]; return c.maps ? `[${c.name}](${c.maps})` : c.name; };
export const linkify = s => (s || "").replace(/(^|\s)(meet\.google\.com\/\S+)/g, "$1https://$2");
export const isExam = e => /partiel|examen/i.test(e.t);
export const isKey = e => isExam(e) || /soutenance/i.test(e.t + " " + e.n);
export const GREY = 0x6b7280, RED = 0xff5c7a, GREEN = 0x00d4a6, PURPLE = 0x7c5cff, ORANGE = 0xffb547;

/* ---------- Progression ---------- */
export const progressOf = (e, now) => Math.max(0, Math.min(1, (now - e.s) / Math.max(1, e.e - e.s)));
export function progressBar(e, now, size = 14) {
  const p = progressOf(e, now), n = Math.round(p * size), bar = "▰".repeat(n) + "▱".repeat(size - n);
  if (now < e.s) return `${bar}\nCommence ${ts(e.s)}`;
  if (now >= e.e) return `${bar} **Terminé ✓**`;
  return `${bar} **${Math.round(p * 100)} %**\nFin ${ts(e.e)} · à ${hm(e.e)}`;
}
export const liveContent = (e, now) => now >= e.e ? "✅ Cours terminé" : now >= e.s ? `🟢 **En cours** — fin à ${hm(e.e)}` : null;

/* ---------- Un cours ---------- */
export function courseEmbed(e, { now = Date.now(), progress = false, site = "", footer = "" } = {}) {
  const c = CAMPUS[campusOf(e.l)];
  const done = progress && now >= e.e;
  const fields = [
    { name: "🕒 Horaire", value: `${hm(e.s)} – ${hm(e.e)}`, inline: true },
    { name: "📍 Salle", value: e.l ? `${e.l}\n**${campusLink(e.l)}**` : "Non précisée", inline: true },
  ];
  if (e.p) fields.push({ name: "👤 Intervenant", value: "`" + e.p + "`", inline: true });
  if (e.n) fields.push({ name: "📝 Note", value: linkify(e.n).slice(0, 1000) });
  if (progress) fields.push({ name: "📊 Progression", value: progressBar(e, now) });
  if (site) fields.push({ name: "🔗 Emploi du temps", value: `[Ouvrir l'EDT](${site})` });
  return { title: e.t.slice(0, 256), url: site || undefined, color: done ? GREY : c.color, fields, footer: { text: (footer ? footer + " · " : "") + c.name } };
}
export const reminderText = (min, first) => {
  const d = min >= 60 && min % 60 === 0 ? `${min / 60}h` : min > 60 ? `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}` : `${min} min`;
  return first ? `⏰ Premier cours dans **${d}** !` : `⏰ Cours dans **${d}** !`;
};

/* ---------- Liste de cours ---------- */
const line = e => `\`${hm(e.s)}–${hm(e.e)}\` **${e.t}**\n${CAMPUS[campusOf(e.l)].sq} ${e.l || "Salle non précisée"}${e.l ? ` · ${campusLink(e.l)}` : ""}${e.p ? ` · \`${e.p}\`` : ""}${e.n ? `\n> ${linkify(e.n).split("\n")[0].slice(0, 120)}` : ""}`;
export function freeSlots(list) {
  const out = [];
  for (let i = 1; i < list.length; i++) if (list[i].s - list[i - 1].e >= 30 * 60e3) out.push([list[i - 1].e, list[i].s]);
  return out;
}
export function dayEmbed(list, day, { site = "", now = Date.now() } = {}) {
  if (!list.length) return { color: GREY, description: `**${cap(dayLabel(day))}** — pas cours 😴` };
  const tot = list.reduce((s, e) => s + (e.e - e.s), 0) / 36e5;
  const free = freeSlots(list).map(([a, b]) => `${hm(a)}–${hm(b)}`);
  const desc = list.map(e => (e.e <= now ? "✓ " : e.s <= now ? "🟢 " : "") + line(e) + (e.s <= now && e.e > now ? `\n${progressBar(e, now, 10)}` : "")).join("\n\n");
  return {
    color: CAMPUS[campusOf(list[0].l)].color,
    title: `${cap(dayLabel(day))} — ${list.length} cours · ${Math.round(tot * 10) / 10} h`,
    description: (desc + (free.length ? `\n\n🟩 **Créneaux libres** : ${free.join(" · ")}` : "") + (site ? `\n\n[Ouvrir l'EDT](${site})` : "")).slice(0, 4096),
  };
}
export function weekEmbed(events, from, { site = "", title = "" } = {}) {
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(from, i);
    const list = onDay(events, d);
    if (!list.length && weekday(d) % 6 === 0) continue;
    days.push(`**${cap(dayShort(d))}**\n` + (list.length ? list.map(e => `\`${hm(e.s)}–${hm(e.e)}\` ${e.t}${e.l ? ` · ${e.l}` : ""}`).join("\n") : "*Pas cours*"));
  }
  const n = events.filter(e => e.s >= from && e.s < addDays(from, 7));
  const tot = n.reduce((s, e) => s + (e.e - e.s), 0) / 36e5;
  return {
    color: PURPLE,
    title: title || `Semaine du ${dayLabel(from)}`,
    description: (days.join("\n\n") || "Aucun cours cette semaine 😴").slice(0, 3900) + (site ? `\n\n[Ouvrir l'EDT](${site})` : ""),
    footer: { text: `${n.length} cours · ${Math.round(tot * 10) / 10} h` },
  };
}

/* ---------- Partiels ---------- */
export function examBlocks(events) {
  const blocks = [];
  for (const e of events.filter(isExam)) {
    const last = blocks[blocks.length - 1];
    if (last && e.s - last[last.length - 1].s < 4 * 864e5) last.push(e); else blocks.push([e]);
  }
  return blocks;
}
export function examEmbed(block, now, site = "") {
  const j = daysUntil(block[0].s, now);
  const lines = block.map(e => `**${dayLabel(e.s)}** · \`${hm(e.s)}–${hm(e.e)}\`\n${e.t.replace(/^Partiels S\d\s*[–-]\s*/, "")}${e.l ? ` · 📍 ${e.l} (${CAMPUS[campusOf(e.l)].name})` : ""}${e.n ? `\n> ⚠️ ${e.n.replace(/\n+/g, " ").trim()}` : ""}`);
  const short = d => new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long" }).format(new Date(d));
  return {
    content: `📚 **Partiels ${j <= 0 ? "aujourd'hui" : `dans ${j} jour${j > 1 ? "s" : ""}`}** (J-${Math.max(0, j)}) — ${block.length} épreuve${block.length > 1 ? "s" : ""}`,
    embed: { color: RED, title: `Partiels du ${short(block[0].s)}${block.length > 1 ? ` au ${short(block[block.length - 1].s)}` : ""}`, url: site || undefined, description: lines.join("\n\n").slice(0, 4000) },
  };
}

/* ---------- Changements d'EDT ---------- */
export function changeEmbeds(d, site = "") {
  const MAX = 8;
  const fmt = e => `${dayLabel(e.s)} · ${hm(e.s)}–${hm(e.e)}${e.l ? " · " + e.l : ""}`;
  const lines = (arr, f) => arr.slice(0, MAX).map(f).join("\n") + (arr.length > MAX ? `\n… et ${arr.length - MAX} autre(s)` : "");
  const what = w => w.type === "time"
    ? `🕒 ${sameDay(w.from.s, w.to.s) ? "" : dayLabel(w.from.s) + " "}${hm(w.from.s)}–${hm(w.from.e)} → ${sameDay(w.from.s, w.to.s) ? "" : dayLabel(w.to.s) + " "}${hm(w.to.s)}–${hm(w.to.e)}`
    : w.type === "loc" ? `📍 ${w.from || "?"} → ${w.to || "?"}${campusOf(w.from) !== campusOf(w.to) ? ` (**${CAMPUS[campusOf(w.to)].name}**)` : ""}`
    : w.type === "prof" ? `👤 ${w.from || "?"} → ${w.to || "?"}` : `📘 ${w.from} → ${w.to}`;
  const out = [];
  if (d.changed.length) out.push({ title: `✏️ ${d.changed.length} cours modifié(s)`, color: ORANGE, description: lines(d.changed, c => `**${c.e.t}** — ${dayLabel(c.e.s)}\n${c.what.map(what).join("\n")}`).slice(0, 4000) });
  if (d.added.length) out.push({ title: `🆕 ${d.added.length} cours ajouté(s)`, color: GREEN, description: lines(d.added, e => `**${e.t}**\n${fmt(e)}`).slice(0, 4000) });
  if (d.removed.length) out.push({ title: `❌ ${d.removed.length} cours supprimé(s)`, color: RED, description: lines(d.removed, e => `~~**${e.t}**~~\n${fmt(e)}`).slice(0, 4000) });
  if (site) out.push({ description: `[Voir l'EDT à jour](${site})`, color: PURPLE });
  return out;
}

/* ---------- Salles libres ---------- */
export function freeRooms(events, t) {
  const rooms = new Map(); // salle → prochaine occupation ce jour-là
  const split = l => (l || "").split(" / ").map(x => x.trim()).filter(x => x && !/distanciel|visio|teams|meet/i.test(x));
  for (const e of events) for (const r of split(e.l)) if (!rooms.has(r)) rooms.set(r, null);
  const busy = new Set();
  for (const e of onDay(events, t)) {
    for (const r of split(e.l)) {
      if (e.s <= t && e.e > t) busy.add(r);
      else if (e.s > t && (rooms.get(r) === null || e.s < rooms.get(r))) rooms.set(r, e.s);
    }
  }
  return [...rooms].filter(([r]) => !busy.has(r)).map(([r, next]) => ({ r, next, c: campusOf(r) }))
    .sort((a, b) => a.c.localeCompare(b.c) || a.r.localeCompare(b.r, "fr", { numeric: true }));
}
export { monday };
