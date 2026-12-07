// Tests locaux : D1 simulée avec SQLite, Discord et iCal simulés.  node --no-warnings test/run.mjs
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";

const here = new URL(".", import.meta.url);
const ICS = fs.readFileSync(new URL("../../edt.ics", here), "utf8");

/* ---------- D1 simulée ---------- */
function d1() {
  const db = new DatabaseSync(":memory:");
  db.exec(fs.readFileSync(new URL("../schema.sql", here), "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: db.prepare(sql).all(...args.map(fix)) }),
    first: async () => db.prepare(sql).get(...args.map(fix)) ?? null,
    run: async () => { const r = db.prepare(sql).run(...args.map(fix)); return { meta: { changes: Number(r.changes) } }; },
    _exec: () => /^\s*select/i.test(sql) ? { results: db.prepare(sql).all(...args.map(fix)) } : (db.prepare(sql).run(...args.map(fix)), { results: [] }),
  });
  const fix = v => v === undefined ? null : typeof v === "boolean" ? Number(v) : v;
  return { prepare: sql => stmt(sql), batch: async list => list.map(s => s._exec()), _db: db };
}

/* ---------- Discord + iCal simulés ---------- */
const calls = [];
let msgId = 1000, failChannel = null;
globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url.includes("ical.example")) return new Response(url.includes("bad") ? "<html>nope</html>" : ICS, { status: 200 });
  const body = opts.body ? JSON.parse(opts.body) : null;
  calls.push({ method: opts.method || "GET", url: url.replace("https://discord.com/api/v10", ""), body });
  if (failChannel && url.includes(`/channels/${failChannel}/`)) return new Response(JSON.stringify({ code: 50013, message: "Missing Permissions" }), { status: 403 });
  if (url.endsWith("/users/@me/channels")) return Response.json({ id: "dm-1" });
  if (opts.method === "POST" && url.includes("/messages")) return Response.json({ id: String(++msgId) });
  if (url.includes("scheduled-events")) return Response.json({ id: "ge-" + (++msgId) });
  return Response.json({});
};
const take = () => calls.splice(0);

const { tick, plan } = await import("../src/cron.js");
const { handle } = await import("../src/interactions.js");
const { parseICS } = await import("../src/ical.js");
const { verify } = await import("../src/discord.js");
const { hm, dayLabel, paris } = await import("../src/time.js");
const worker = (await import("../src/index.js")).default;

const env = {
  DB: d1(), DISCORD_TOKEN: "x", DISCORD_APP_ID: "app", OWNER_ID: "owner",
  ENC_KEY: Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString("base64"),
  SEED: "GBS2 | https://ical.example/gbs2.ics\nGTECH 1 | https://ical.example/gtech1.ics\n# commentaire\nCassé | https://ical.example/bad.ics",
};
const waits = [];
const ctx = { waitUntil: p => waits.push(p) };
const flush = async () => { await Promise.all(waits.splice(0)); };
const guild = "g1", admin = { user: { id: "u-admin" }, permissions: String(1 << 5) }, eleve = { user: { id: "u-eleve" }, permissions: "0" };
const call = async (i) => { const r = await handle(env, { guild_id: guild, channel_id: "c-general", token: "tok", ...i }, ctx); return r.json(); };
const cmd = (name, options = [], member = admin) => call({ type: 2, member, data: { name, options } });
const comp = (custom_id, values, member = admin) => call({ type: 3, member, data: { custom_id, values } });
const modal = (custom_id, fields, member = admin) => call({ type: 5, member, data: { custom_id, components: Object.entries(fields).map(([k, v]) => ({ type: 1, components: [{ type: 4, custom_id: k, value: v }] })) } });
let ok = 0; const t = async (name, fn) => { await fn(); ok++; console.log("✓", name); };

/* ---------- Tests ---------- */
await t("lecture iCal + heure de Paris", () => {
  const ev = parseICS(ICS);
  assert.ok(ev.length > 100);
  const pfj = ev.find(e => e.u === "6254038");
  assert.equal(new Date(pfj.s).toISOString(), "2026-11-19T08:00:00.000Z"); // 9h à Paris (UTC+1)
  assert.equal(hm(pfj.s), "09h00"); assert.equal(hm(pfj.e), "13h00");
  assert.equal(pfj.t, "Pilotage financier et juridique - création d'entreprise (niveau 2)");
  assert.equal(pfj.p, "LACRAMPE-CAMUS Vincent"); assert.equal(pfj.l, "H4 - Aloy");
  assert.equal(new Date(paris(2026, 7, 1, 9)).toISOString(), "2026-07-01T07:00:00.000Z"); // heure d'été
  assert.equal(dayLabel(pfj.s), "jeudi 19 novembre");
});

await t("signature Discord", async () => {
  const kp = await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const pub = Buffer.from(await webcrypto.subtle.exportKey("raw", kp.publicKey)).toString("hex");
  const body = '{"type":1}', time = "123";
  const sig = Buffer.from(await webcrypto.subtle.sign("Ed25519", kp.privateKey, new TextEncoder().encode(time + body))).toString("hex");
  const req = s => new Request("https://x/interactions", { method: "POST", headers: { "X-Signature-Ed25519": s, "X-Signature-Timestamp": time }, body });
  assert.equal(await verify(req(sig), body, pub), true);
  assert.equal(await verify(req(sig.replace(/^./, c => c === "a" ? "b" : "a")), body, pub), false);
  const e2 = { ...env, DISCORD_PUBLIC_KEY: pub };
  const r = await worker.fetch(req(sig), e2, ctx); assert.deepEqual(await r.json(), { type: 1 });
  const bad = await worker.fetch(req("00".repeat(64)), e2, ctx); assert.equal(bad.status, 401);
});

const now0 = paris(2026, 12, 8, 6, 0); // mardi 8 décembre, 6h
await t("classes du SEED ajoutées au premier passage (le lien cassé est ignoré)", async () => {
  await tick(env, now0);
  const cat = (await env.DB.prepare("SELECT name FROM catalog ORDER BY name").all()).results.map(r => r.name);
  assert.deepEqual(cat, ["GBS2", "GTECH 1"]);
  const src = await env.DB.prepare("SELECT url FROM sources LIMIT 1").first();
  assert.ok(!src.url.includes("ical.example"), "le lien est chiffré");
});

await t("un élève ne peut pas lancer /setup", async () => {
  const r = await cmd("setup", [], eleve);
  assert.match(r.data.content, /Gérer le serveur/);
});

await t("/setup : classe + rôle + salon + valider", async () => {
  let r = await cmd("setup");
  assert.equal(r.data.flags, 64);
  const opts = r.data.components[0].components[0].options.map(o => o.label);
  assert.deepEqual(opts, ["GBS2", "GTECH 1", "Mon propre lien iCal"]);
  assert.equal(r.data.components[3].components[0].disabled, true);
  r = await comp("su:class", ["cat:GBS2"]); assert.equal(r.type, 7);
  r = await comp("su:role", ["r-gbs2"]);
  r = await comp("su:chan", ["c-edt"]);
  assert.match(r.data.content, /GBS2/); assert.match(r.data.content, /<@&r-gbs2>/); assert.match(r.data.content, /<#c-edt>/);
  assert.equal(r.data.components[3].components[0].disabled, false);
  take();
  r = await comp("su:ok", []); assert.equal(r.type, 6);
  await flush();
  const c = take();
  const welcome = c.find(x => x.url === "/channels/c-edt/messages");
  assert.ok(welcome, "message de bienvenue envoyé"); assert.match(welcome.body.content, /GBS2/);
  assert.deepEqual(welcome.body.allowed_mentions.roles, [], "pas de ping dans le message de bienvenue");
  const done = c.find(x => x.url.includes("/webhooks/app/tok/messages/@original"));
  assert.match(done.body.content, /C'est prêt/);
  const cfg = await env.DB.prepare("SELECT * FROM configs").first();
  assert.equal(cfg.label, "GBS2"); assert.equal(cfg.role_id, "r-gbs2"); assert.equal(cfg.channel_id, "c-edt");
});

await t("/setup avec son propre lien iCal (et un lien refusé)", async () => {
  let r = await comp("su:class", ["custom"]); assert.equal(r.type, 9);
  r = await modal("su:modal", { url: "pas un lien", name: "" }); assert.match(r.data.content, /pas un lien valide/);
  r = await modal("su:modal", { url: "https://ical.example/bad.ics", name: "Test" });
  assert.match(r.data.content, /Test/); assert.doesNotMatch(JSON.stringify(r), /bad\.ics/, "le lien complet n'est pas réaffiché");
  await comp("su:chan", ["c-perso"]); take();
  await comp("su:ok", []); await flush();
  assert.match(take().find(x => x.url.includes("@original")).body.content, /ne marche pas/);
  await modal("su:modal", { url: "webcal://ical.example/perso.ics", name: "GBS2 groupe B" });
  failChannel = "c-perso"; await comp("su:ok", []); await flush(); failChannel = null;
  assert.match(take().find(x => x.url.includes("@original")).body.content, /Je ne peux pas écrire/);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM configs").first()).n, 1, "pas de config si le salon est inaccessible");
  await comp("su:ok", []); await flush();
  assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM configs").first()).n, 2);
  await comp("su:cancel", []);
});

const day = (h, m = 0) => paris(2026, 12, 8, h, m);
await t("planning du mardi 8/12 (Plan marketing 9h–13h)", async () => {
  const cfg = await env.DB.prepare("SELECT * FROM configs WHERE label = 'GBS2'").first();
  const src = await env.DB.prepare("SELECT events FROM sources WHERE id = ?").bind(cfg.source_id).first();
  const jobs = plan(cfg, JSON.parse(src.events), [], day(6));
  const list = jobs.filter(j => j.kind !== "gsync").map(j => `${hm(j.at)} ${j.kind}${j.ev ? " " + j.ev.t : ""}`);
  console.log("   ", list.join(" | "));
  assert.ok(list.includes("07h00 prog"));
  assert.ok(list.some(x => x.startsWith("08h00 rem Plan marketing")));
});

await t("tâche minute : programme 7h, rappel 8h (avec ping), barre qui avance, puis Terminé", async () => {
  const gbs = await env.DB.prepare("SELECT * FROM configs WHERE label = 'GBS2'").first();
  // on ne garde que GBS2 pour lire les appels facilement
  await env.DB.prepare("DELETE FROM configs WHERE id <> ?").bind(gbs.id).run();
  take();
  await tick(env, day(7)); let c = take().filter(x => x.url.startsWith("/channels/"));
  assert.equal(c.length, 1); assert.match(c[0].body.content, /Programme du jour/); assert.deepEqual(c[0].body.allowed_mentions.roles, []);
  await tick(env, day(7, 1)); assert.equal(take().filter(x => x.url.startsWith("/channels/")).length, 0, "pas de doublon");
  await tick(env, day(8)); c = take().filter(x => x.url.startsWith("/channels/"));
  const rem = c.find(x => /Premier cours dans \*\*1h\*\*/.test(x.body.content));
  assert.ok(rem, "rappel 1h avant"); assert.match(rem.body.content, /^<@&r-gbs2>/); assert.deepEqual(rem.body.allowed_mentions.roles, ["r-gbs2"]);
  assert.match(JSON.stringify(rem.body.embeds), /Progression/);
  await tick(env, day(8, 30)); assert.equal(take().filter(x => x.method === "PATCH").length, 0, "pas de modif avant le début");
  await tick(env, day(9)); c = take().filter(x => x.method === "PATCH");
  assert.equal(c.length, 1); assert.match(c[0].body.content, /En cours/); assert.match(JSON.stringify(c[0].body.embeds), /0 %/);
  await tick(env, day(9, 3)); assert.equal(take().filter(x => x.method === "PATCH").length, 0, "pas avant 5 min");
  await tick(env, day(11)); c = take().filter(x => x.method === "PATCH");
  assert.match(JSON.stringify(c[0].body.embeds), /50 %/);
  assert.equal(c[0].body.allowed_mentions.roles.length, 0, "les modifs ne re-pinguent pas");
  await tick(env, day(13)); c = take().filter(x => x.method === "PATCH");
  assert.match(c[0].body.content, /terminé/); assert.match(JSON.stringify(c[0].body.embeds), /Terminé/);
  await tick(env, day(13, 10)); assert.equal(take().filter(x => x.method === "PATCH").length, 0, "plus suivi après la fin");
});

await t("/config : bouton, horaires, salon de logs", async () => {
  let r = await cmd("config");
  assert.match(r.data.content, /premier cours \*\*60 min avant\*\*/);
  const cid = r.data.components.find(x => x.components[0].custom_id.startsWith("cf:t:")).components[0].custom_id;
  r = await comp(cid, []); assert.match(r.data.content, /Désactivé : Barre de progression/);
  const id = cid.split(":").pop();
  r = await comp(`cf:times:${id}`, []); assert.equal(r.type, 9);
  r = await modal(`cf:modal:${id}`, { r1: "45", r2: "10", prog: "7h30", exclude: "japonais, espagnol" });
  assert.match(r.data.content, /45 min avant/); assert.match(r.data.content, /07:30/); assert.match(r.data.content, /`japonais`/);
  r = await modal(`cf:modal:${id}`, { r1: "abc", r2: "10", prog: "", exclude: "" }); assert.match(r.data.content, /❌/);
  r = await comp(`cf:log:${id}`, ["c-logs"]); assert.match(r.data.content, /<#c-logs>/);
  r = await comp(`cf:t:bar:${id}`, []); assert.match(r.data.content, /Activé/);
  r = await comp(`cf:t:bar:${id}`, [], eleve); assert.match(r.data.content, /Gérer le serveur/);
});

await t("erreur d'envoi signalée dans le salon de logs", async () => {
  take(); failChannel = "c-edt";
  await tick(env, paris(2026, 12, 9, 7, 30)); failChannel = null;
  const c = take().filter(x => x.url === "/channels/c-logs/messages");
  assert.ok(c.length >= 1); assert.match(c[0].body.content, /pas le droit d'écrire/);
});

await t("commandes des élèves : /edt, /prochain, /partiels, /salles-libres, /statut", async () => {
  const at = paris(2026, 12, 8, 10, 0);
  const realNow = Date.now; Date.now = () => at;
  try {
    let r = await cmd("edt", [], eleve); assert.match(r.data.embeds[0].title, /Mardi 8 décembre/i); assert.match(r.data.embeds[0].description, /Plan marketing/);
    r = await cmd("edt", [{ name: "quand", value: "week" }], eleve); assert.match(r.data.embeds[0].title, /Semaine du lundi 7 décembre/);
    r = await cmd("prochain", [], eleve); assert.match(r.data.content, /En cours/); assert.match(JSON.stringify(r.data.embeds), /25 %/);
    r = await cmd("partiels", [], eleve); assert.ok(r.data.content);
    r = await cmd("salles-libres", [], eleve); assert.match(r.data.embeds[0].title, /Salles libres/); assert.doesNotMatch(r.data.embeds[0].description, /`105`/, "105 est occupée");
    r = await cmd("salles-libres", [{ name: "heure", value: "25h" }], eleve); assert.match(r.data.content, /invalide/);
    r = await cmd("statut", [], eleve); assert.match(r.data.embeds[0].title, /GBS2/);
    r = await cmd("aide", [], eleve); assert.match(r.data.content, /\/me-rappeler/);
  } finally { Date.now = realNow; }
});

await t("/me-rappeler : message privé de confirmation puis rappel 20 min avant", async () => {
  take();
  let r = await cmd("me-rappeler", [{ name: "delai", value: 20 }, { name: "exclure", value: "anglais" }], eleve); assert.equal(r.type, 5);
  await flush();
  let c = take();
  assert.ok(c.find(x => x.url === "/users/@me/channels")); assert.ok(c.find(x => x.url === "/channels/dm-1/messages"));
  await tick(env, paris(2026, 12, 8, 8, 40));
  c = take().filter(x => x.url === "/channels/dm-1/messages");
  assert.equal(c.length, 1); assert.match(c[0].body.content, /20 min/);
  r = await cmd("me-rappeler", [{ name: "delai", value: 0 }], eleve); assert.match(r.data.content, /plus de rappels/);
});

await t("alerte quand l'EDT change", async () => {
  const src = await env.DB.prepare("SELECT * FROM sources WHERE name = 'GBS2'").first();
  const ev = JSON.parse(src.events);
  const i = ev.findIndex(e => e.s > paris(2026, 12, 10)); ev[i] = { ...ev[i], l: "Salle fantôme" };
  await env.DB.prepare("UPDATE sources SET events = ?, hash = 'old', fetched_at = 0 WHERE id = ?").bind(JSON.stringify(ev), src.id).run();
  take(); await tick(env, paris(2026, 12, 9, 12, 0));
  const a = take().find(x => x.url === "/channels/c-edt/messages" && /a changé/.test(x.body.content));
  assert.ok(a, "alerte envoyée"); assert.match(JSON.stringify(a.body.embeds), /Salle fantôme/);
});

await t("/admin-classe réservé au propriétaire", async () => {
  let r = await cmd("admin-classe", [{ type: 1, name: "liste", options: [] }]); assert.match(r.data.content, /propriétaire/);
  r = await call({ type: 2, member: { user: { id: "owner" }, permissions: "8" }, data: { name: "admin-classe", options: [{ type: 1, name: "ajouter", options: [{ name: "nom", value: "GTECH 2" }, { name: "lien", value: "https://ical.example/g2.ics" }] }] } });
  assert.equal(r.type, 5); await flush();
  assert.ok((await env.DB.prepare("SELECT * FROM catalog WHERE name = 'GTECH 2'").first()));
});

await t("événements Discord pour les partiels", async () => {
  const cfg = await env.DB.prepare("SELECT * FROM configs").first();
  take(); await tick(env, paris(2026, 12, 20, 9, 0));
  const ev = take().filter(x => x.url.includes("scheduled-events"));
  console.log(`    ${ev.length} événement(s) créé(s)${ev[0] ? " : " + ev[0].body.name : ""}`);
  if (ev.length) assert.equal(ev[0].body.entity_type, 3);
  assert.ok(cfg);
});

console.log(`\n${ok} tests OK`);
