// Enregistre les commandes slash auprès de Discord.  DISCORD_TOKEN=… DISCORD_APP_ID=… node scripts/register.mjs
import { COMMANDS } from "../src/commands-def.js";
const { DISCORD_TOKEN, DISCORD_APP_ID } = process.env;
if (!DISCORD_TOKEN || !DISCORD_APP_ID) { console.error("DISCORD_TOKEN et DISCORD_APP_ID sont nécessaires"); process.exit(1); }
const r = await fetch(`https://discord.com/api/v10/applications/${DISCORD_APP_ID}/commands`, {
  method: "PUT",
  headers: { Authorization: `Bot ${DISCORD_TOKEN}`, "Content-Type": "application/json" },
  body: JSON.stringify(COMMANDS),
});
const data = await r.json();
if (!r.ok) { console.error("Erreur", r.status, JSON.stringify(data, null, 1)); process.exit(1); }
console.log(`${data.length} commandes enregistrées : ${data.map(c => "/" + c.name).join(" ")}`);
