// Heures de Paris dans un Worker (qui tourne en UTC)
export const TZ = "Europe/Paris";
const dtf = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", weekday: "short",
});
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Composantes de la date à Paris */
export function parts(ms) {
  const o = {};
  for (const p of dtf.formatToParts(new Date(ms))) o[p.type] = p.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, s: +o.second, wd: WD[o.weekday] };
}
const offset = ms => { const p = parts(ms); return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000; };

/** Heure de Paris → timestamp (gère le changement d'heure) */
export function paris(y, mo, d, h = 0, mi = 0) {
  const g = Date.UTC(y, mo - 1, d, h, mi);
  const o = offset(g);
  let r = g - o;
  const o2 = offset(r);
  if (o2 !== o) r = g - o2;
  return r;
}
export const startOfDay = ms => { const p = parts(ms); return paris(p.y, p.mo, p.d); };
export const addDays = (ms, n) => { const p = parts(ms); return paris(p.y, p.mo, p.d + n, p.h, p.mi); };
export const at = (dayMs, hhmm) => { const p = parts(dayMs); const [h, m] = hhmm.split(":").map(Number); return paris(p.y, p.mo, p.d, h, m); };
export const dayKey = ms => { const p = parts(ms); return `${p.y}-${String(p.mo).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`; };
export const sameDay = (a, b) => dayKey(a) === dayKey(b);
export const weekday = ms => parts(ms).wd;
/** Lundi 0h de la semaine */
export const monday = ms => { const p = parts(ms); return paris(p.y, p.mo, p.d - (p.wd + 6) % 7); };
export const daysUntil = (ms, now) => Math.round((startOfDay(ms) - startOfDay(now)) / 864e5);

const pad = n => String(n).padStart(2, "0");
export const hm = ms => { const p = parts(ms); return `${pad(p.h)}h${pad(p.mi)}`; };
const fr = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });
const frShort = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
export const dayLabel = ms => fr.format(new Date(ms));
export const dayShort = ms => frShort.format(new Date(ms));
export const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
/** Timestamp Discord qui se met à jour tout seul chez chacun */
export const ts = (ms, f = "R") => `<t:${Math.floor(ms / 1000)}:${f}>`;
export function dur(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return m + " min";
  const h = Math.floor(m / 60), r = m % 60;
  return h + "h" + (r ? pad(r) : "");
}
