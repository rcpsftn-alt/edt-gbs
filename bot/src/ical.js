// Lecture d'un iCal (format Aimaira « Titre | Format | Prof » ou iCal classique)
import { paris } from "./time.js";

const unesc = s => (s || "").replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\;/g, ";").replace(/\\\\/g, "\\").trim();

function when(line) {
  const m = line.match(/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?)?(Z)?/);
  if (!m) return NaN;
  const [, y, mo, d, h = "00", mi = "00", , z] = m;
  return z ? Date.UTC(+y, +mo - 1, +d, +h, +mi) : paris(+y, +mo, +d, +h, +mi);
}

/** → [{ u, s, e, t, m, p, l, n }] triés (u: uid, s/e: début/fin en ms, t: titre, m: format, p: prof, l: salle, n: note) */
export function parseICS(txt) {
  txt = txt.replace(/\r?\n[ \t]/g, "");
  const out = [];
  for (const b of txt.split("BEGIN:VEVENT").slice(1)) {
    const block = b.split("END:VEVENT")[0];
    const g = k => { const m = block.match(new RegExp("^" + k + "(?:;[^:\\r\\n]*)?:(.*)$", "m")); return m ? m[1].trim() : ""; };
    const s = when(g("DTSTART")); if (isNaN(s)) continue;
    let e = when(g("DTEND")); if (isNaN(e) || e < s) e = s;
    if (/^CANCELLED$/i.test(g("STATUS"))) continue;
    const parts = unesc(g("SUMMARY")).split("|").map(x => x.trim());
    const loc = [...new Set(unesc(g("LOCATION")).split(",").map(x => x.trim()).filter(Boolean))].join(" / ");
    out.push({
      u: g("UID"), s, e,
      t: (parts[0] || "Sans titre").replace(/\s*(1ère|2ème|3ème|4ème|5ème) année\s*$/i, ""),
      m: parts[1] || "", p: (parts[2] || "").split(",")[0].trim(), l: loc, n: unesc(g("DESCRIPTION")),
    });
  }
  return out.sort((a, b) => a.s - b.s);
}

/** Petite empreinte pour détecter un changement */
export async function hash(str) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, "0")).join("");
}

/** Différences à venir entre deux versions d'un EDT */
export function diff(oldEv, newEv, now, horizonDays = 60) {
  const lim = now + horizonDays * 864e5;
  const key = e => e.u || `${e.t}|${e.s}`;
  const O = new Map(oldEv.map(e => [key(e), e])), N = new Map(newEv.map(e => [key(e), e]));
  const added = [], removed = [], changed = [];
  for (const [k, e] of N) {
    if (e.e < now || e.s > lim) continue;
    const o = O.get(k);
    if (!o) { added.push(e); continue; }
    const what = [];
    if (o.s !== e.s || o.e !== e.e) what.push({ type: "time", from: o, to: e });
    if (o.l !== e.l) what.push({ type: "loc", from: o.l, to: e.l });
    if (o.p !== e.p) what.push({ type: "prof", from: o.p, to: e.p });
    if (o.t !== e.t) what.push({ type: "title", from: o.t, to: e.t });
    if (what.length) changed.push({ e, what });
  }
  for (const [k, o] of O) if (!N.has(k) && o.e > now && o.s < lim) removed.push(o);
  return { added, removed, changed, total: added.length + removed.length + changed.length };
}
