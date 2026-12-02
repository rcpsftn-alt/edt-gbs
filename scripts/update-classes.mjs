// Récupère les EDT des autres classes.
// Écrit classes/<slug>.ics et classes/classes.json. N'envoie AUCUN message Discord.
import fs from "node:fs";

// Sources : secrets ICAL_1 … ICAL_20 (valeur « Nom | lien » ou juste le lien), et/ou ICAL_ALL (une ligne « Nom | lien » par classe).
// Noms affichés personnalisables dans classes/noms.json : { "ICAL_1": "GBS1 groupe A" }
const list = [];
const noms = fs.existsSync("classes/noms.json") ? JSON.parse(fs.readFileSync("classes/noms.json", "utf8")) : {};
for (let i = 1; i <= 20; i++) {
  const v = (process.env["ICAL_" + i] || "").trim(); if (!v) continue;
  const p = v.lastIndexOf("|");
  const url = (p < 0 ? v : v.slice(p + 1)).trim(), name = p < 0 ? "" : v.slice(0, p).trim();
  if (/^https?:\/\//.test(url)) list.push({ name: noms["ICAL_" + i] || name || `Classe ${i}`, url });
}
(process.env.ICAL_ALL || "").split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("#")).forEach(l => {
  const i = l.lastIndexOf("|"); if (i < 0) return;
  const name = l.slice(0, i).trim(), url = l.slice(i + 1).trim();
  if (name && /^https?:\/\//.test(url)) list.push({ name, url });
});
const slug = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "classe";

fs.mkdirSync("classes", { recursive: true });
const prev = fs.existsSync("classes/classes.json") ? JSON.parse(fs.readFileSync("classes/classes.json", "utf8")) : { classes: [] };
const out = [];
const used = new Set();
for (const c of list) {
  let s = slug(c.name); while (used.has(s)) s += "-2"; used.add(s);
  const old = prev.classes.find(p => p.slug === s);
  try {
    const r = await fetch(c.url); if (!r.ok) throw new Error("HTTP " + r.status);
    const t = await r.text(); if (!t.includes("BEGIN:VCALENDAR")) throw new Error("iCal invalide");
    fs.writeFileSync(`classes/${s}.ics`, t);
    out.push({ name: c.name, slug: s, events: (t.match(/BEGIN:VEVENT/g) || []).length, updated: new Date().toISOString(), ok: true });
    console.log(`✓ ${c.name} (${s})`);
  } catch (e) {
    console.log(`✗ ${c.name} : ${e.message}`);
    out.push({ ...(old || { name: c.name, slug: s, events: 0 }), name: c.name, ok: false, error: e.message });
  }
  await new Promise(r => setTimeout(r, 400));
}
// fichiers des classes retirées de la liste
for (const f of fs.readdirSync("classes")) if (f.endsWith(".ics") && !used.has(f.slice(0, -4))) fs.rmSync(`classes/${f}`);
fs.writeFileSync("classes/classes.json", JSON.stringify({ updated: new Date().toISOString(), classes: out }, null, 1) + "\n");
console.log(`${out.filter(c => c.ok).length}/${out.length} classe(s) à jour`);
