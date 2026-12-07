// Accès à la base D1 + chiffrement des liens iCal
import { parseICS, hash } from "./ical.js";

export const DEFAULTS = {
  r1: 60,          // rappel du premier cours de la journée (min, 0 = off)
  r2: 15,          // rappel des cours suivants (min, 0 = off)
  prog: "07:00",   // programme du jour ("" = off)
  bar: true,       // barre de progression
  recap: true,     // récap de la semaine le dimanche 20h
  partiels: true,  // compte à rebours J-7 / J-3 / J-1
  events: true,    // événements Discord pour les partiels et soutenances
  changes: true,   // alerte quand l'EDT change
  exclude: [],     // mots-clés des cours à ignorer
  log: "",         // salon de logs
};
export const settingsOf = c => ({ ...DEFAULTS, ...(typeof c.settings === "string" ? JSON.parse(c.settings || "{}") : c.settings || {}) });
export const excluded = (e, list) => list.some(k => k && (e.t + " " + e.m).toLowerCase().includes(k.toLowerCase()));

/* ---------- Chiffrement (clé ENC_KEY : 32 octets en base64) ---------- */
const b64 = u8 => btoa(String.fromCharCode(...u8));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
let keyP = null;
const key = env => keyP ||= crypto.subtle.importKey("raw", unb64(env.ENC_KEY), "AES-GCM", false, ["encrypt", "decrypt"]);
export async function encrypt(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(env), new TextEncoder().encode(text)));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return b64(out);
}
export async function decrypt(env, s) {
  const u = unb64(s);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.slice(0, 12) }, await key(env), u.slice(12)));
}
export const normUrl = u => u.trim().replace(/^webcal:\/\//i, "https://");
export const sourceId = async url => (await hash(normUrl(url))).slice(0, 20);
export const mask = u => { try { const x = new URL(u); return `${x.host}/…${u.slice(-4)}`; } catch { return "…" + u.slice(-4); } };

/* ---------- Télécharger un iCal ---------- */
export async function fetchICS(url) {
  const r = await fetch(normUrl(url), { headers: { "User-Agent": "edt-bot/1.0 (+calendar reader)", Accept: "text/calendar,*/*" }, cf: { cacheTtl: 0 } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const t = await r.text();
  if (!t.includes("BEGIN:VCALENDAR")) throw new Error("ce lien ne renvoie pas un calendrier iCal");
  if (t.length > 8e6) throw new Error("calendrier trop gros");
  const events = parseICS(t);
  return { events, hash: await hash(JSON.stringify(events)) };
}

/** Crée (ou retrouve) une source à partir d'un lien, et la télécharge tout de suite */
export async function upsertSource(env, url, name) {
  const id = await sourceId(url);
  const got = await fetchICS(url); // lève une erreur si le lien est mauvais
  const enc = await encrypt(env, normUrl(url));
  await env.DB.prepare(`INSERT INTO sources (id, url, name, events, hash, fetched_at, ok, error, fails) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, NULL, 0)
    ON CONFLICT(id) DO UPDATE SET url=?2, name=COALESCE(sources.name, ?3), events=?4, hash=?5, fetched_at=?6, ok=1, error=NULL, fails=0`)
    .bind(id, enc, name || null, JSON.stringify(got.events), got.hash, Date.now()).run();
  return { id, count: got.events.length };
}

export const getConfigs = (env, guild) => env.DB.prepare("SELECT * FROM configs WHERE guild_id = ? ORDER BY id").bind(guild).all().then(r => r.results);
export const getConfig = (env, id) => env.DB.prepare("SELECT * FROM configs WHERE id = ?").bind(id).first();
export const getSource = (env, id) => env.DB.prepare("SELECT * FROM sources WHERE id = ?").bind(id).first();
export const eventsOf = src => { try { return JSON.parse(src?.events || "[]"); } catch { return []; } };
export const getCatalog = env => env.DB.prepare("SELECT c.name, c.source_id, c.site, s.fetched_at, s.ok FROM catalog c LEFT JOIN sources s ON s.id = c.source_id ORDER BY c.name").all().then(r => r.results);
export async function saveSettings(env, id, settings) {
  await env.DB.prepare("UPDATE configs SET settings = ? WHERE id = ?").bind(JSON.stringify(settings), id).run();
}
export async function deleteConfig(env, id) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM configs WHERE id = ?").bind(id),
    env.DB.prepare("DELETE FROM sent WHERE config_id = ?").bind(id),
    env.DB.prepare("DELETE FROM subs WHERE config_id = ?").bind(id),
    env.DB.prepare("DELETE FROM gevents WHERE config_id = ?").bind(id),
  ]);
}
export async function getDraft(env, id) {
  const r = await env.DB.prepare("SELECT data FROM drafts WHERE id = ?").bind(id).first();
  return r ? JSON.parse(r.data) : {};
}
export const putDraft = (env, id, data) => env.DB.prepare("INSERT OR REPLACE INTO drafts (id, data, at) VALUES (?, ?, ?)").bind(id, JSON.stringify(data), Date.now()).run();
export const meta = {
  get: (env, k) => env.DB.prepare("SELECT v FROM meta WHERE k = ?").bind(k).first().then(r => r?.v ?? null),
  set: (env, k, v) => env.DB.prepare("INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)").bind(k, v).run(),
};
