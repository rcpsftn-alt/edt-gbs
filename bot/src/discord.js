// Appels à l'API Discord + vérification des requêtes
const API = "https://discord.com/api/v10";
export const EPHEMERAL = 64;
export const T = { PONG: 1, MESSAGE: 4, DEFER: 5, DEFER_UPDATE: 6, UPDATE: 7, AUTOCOMPLETE: 8, MODAL: 9 };

const hex = h => new Uint8Array(h.match(/../g).map(b => parseInt(b, 16)));
let keyCache = null;
export async function verify(req, body, publicKey) {
  const sig = req.headers.get("X-Signature-Ed25519"), time = req.headers.get("X-Signature-Timestamp");
  if (!sig || !time || !publicKey) return false;
  try {
    if (!keyCache || keyCache.pk !== publicKey) keyCache = { pk: publicKey, key: await crypto.subtle.importKey("raw", hex(publicKey), { name: "Ed25519" }, false, ["verify"]) };
    return await crypto.subtle.verify({ name: "Ed25519" }, keyCache.key, hex(sig), new TextEncoder().encode(time + body));
  } catch { return false; }
}

export const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });

/** Appel REST avec le jeton du bot. Renvoie { ok, status, data } (ne lève jamais) */
export async function api(env, method, path, body, budget) {
  if (budget) { if (budget.req <= 0) return { ok: false, status: 0, data: { message: "budget" } }; budget.req--; }
  const opts = { method, headers: { Authorization: `Bot ${env.DISCORD_TOKEN}`, "User-Agent": "DiscordBot (edt-bot, 1.0)" } };
  if (body !== undefined) { opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(body); }
  try {
    let r = await fetch(API + path, opts);
    if (r.status === 429) {
      const d = await r.json().catch(() => ({}));
      if ((d.retry_after || 9) < 3) { await new Promise(res => setTimeout(res, (d.retry_after || 1) * 1000)); r = await fetch(API + path, opts); }
      else return { ok: false, status: 429, data: d };
    }
    const data = r.status === 204 ? null : await r.json().catch(() => null);
    if (!r.ok) console.log(`Discord ${method} ${path} → ${r.status}`, JSON.stringify(data).slice(0, 300));
    return { ok: r.ok, status: r.status, data };
  } catch (e) { console.log("Discord fetch", e.message); return { ok: false, status: 0, data: { message: e.message } }; }
}
export const send = (env, channel, payload, budget) => api(env, "POST", `/channels/${channel}/messages`, payload, budget);
export const edit = (env, channel, id, payload, budget) => api(env, "PATCH", `/channels/${channel}/messages/${id}`, payload, budget);

/** Message privé (renvoie aussi l'id du salon privé pour le mettre en cache) */
export async function dm(env, user, payload, dmChannel, budget) {
  let ch = dmChannel;
  if (!ch) { const r = await api(env, "POST", "/users/@me/channels", { recipient_id: user }, budget); if (!r.ok) return { ...r, dmChannel: null }; ch = r.data.id; }
  return { ...(await send(env, ch, payload, budget)), dmChannel: ch };
}
/** Modifie la réponse d'origine d'une interaction (après un DEFER) */
export const followup = (env, token, payload) => fetch(`${API}/webhooks/${env.DISCORD_APP_ID}/${token}/messages/@original`, {
  method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
}).catch(e => console.log("followup", e.message));

export const mentions = role => ({ parse: [], roles: role ? [role] : [] });
export const errText = r => r.status === 403 || r.data?.code === 50013 || r.data?.code === 50001
  ? "le bot n'a pas le droit d'écrire dans ce salon (permissions « Voir le salon », « Envoyer des messages » et « Intégrer des liens »)"
  : r.status === 404 ? "salon introuvable (supprimé ?)" : `erreur Discord ${r.status} ${r.data?.message || ""}`;
