// Bot EDT — Cloudflare Worker
//  POST /interactions : commandes Discord
//  tâche planifiée chaque minute : rappels, programme du jour, barre de progression, mise à jour des EDT
import { verify, json } from "./discord.js";
import { handle } from "./interactions.js";
import { tick } from "./cron.js";

const PERMS = String((1n << 10n) | (1n << 11n) | (1n << 14n) | (1n << 17n) | (1n << 33n)); // voir, écrire, liens, mentionner les rôles, gérer les événements

function home(env) {
  const invite = `https://discord.com/oauth2/authorize?client_id=${env.DISCORD_APP_ID}&scope=bot%20applications.commands&permissions=${PERMS}`;
  return new Response(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bot EDT</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0f14;color:#e8eaf2;font:16px/1.5 system-ui,sans-serif;padding:16px}
main{max-width:520px}h1{font-size:28px;margin:0 0 8px}p{color:#8a90a6}a.b{display:inline-block;margin-top:12px;background:#5865f2;color:#fff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:10px}
li{margin:4px 0}</style></head><body><main><h1>📅 Bot EDT</h1><p>L'emploi du temps de ta classe sur ton serveur Discord : programme du jour, rappels avant chaque cours avec barre de progression, partiels, salles libres et alertes quand l'EDT change.</p>
<ol><li>Ajoute le bot à ton serveur</li><li>Lance <b>/setup</b> : choisis ta classe (ou colle ton lien iCal), le rôle à ping et le salon</li><li>C'est tout. Les réglages sont dans <b>/config</b>.</li></ol>
<a class="b" href="${invite}">Ajouter à Discord</a></main></body></html>`, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "POST" && url.pathname === "/interactions") {
      const body = await req.text();
      if (!(await verify(req, body, env.DISCORD_PUBLIC_KEY))) return new Response("Signature invalide", { status: 401 });
      try { return await handle(env, JSON.parse(body), ctx); }
      catch (e) {
        console.log("Erreur interaction", e.stack || e.message);
        return json({ type: 4, data: { content: "❌ Oups, une erreur est survenue. Réessaie dans un instant.", flags: 64 } });
      }
    }
    if (url.pathname === "/invite") return Response.redirect(`https://discord.com/oauth2/authorize?client_id=${env.DISCORD_APP_ID}&scope=bot%20applications.commands&permissions=${PERMS}`, 302);
    if (url.pathname === "/") return home(env);
    return new Response("Introuvable", { status: 404 });
  },
  async scheduled(event, env, ctx) {
    const r = await tick(env, event.scheduledTime || Date.now());
    if (r.due) console.log(`${r.due} envoi(s) · budget restant ${r.left}`);
  },
};
