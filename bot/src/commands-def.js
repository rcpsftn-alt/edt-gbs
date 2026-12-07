// Définition des commandes slash (enregistrées par scripts/register.mjs)
const GUILD = { contexts: [0], integration_types: [0] };
const MANAGE_GUILD = String(1 << 5);
const classe = { type: 3, name: "classe", description: "La classe (si le serveur en suit plusieurs)", required: false, autocomplete: true };

export const COMMANDS = [
  { name: "setup", description: "Configurer le bot : classe (ou lien iCal), rôle à ping et salon", default_member_permissions: MANAGE_GUILD, ...GUILD },
  { name: "config", description: "Réglages : rappels, programme du jour, barre de progression, logs…", default_member_permissions: MANAGE_GUILD, ...GUILD },
  { name: "edt", description: "Voir l'emploi du temps", ...GUILD, options: [
    { type: 3, name: "quand", description: "Quel jour", required: false, choices: [
      { name: "Aujourd'hui", value: "today" }, { name: "Demain", value: "tomorrow" },
      { name: "Cette semaine", value: "week" }, { name: "Semaine prochaine", value: "next" }] },
    classe] },
  { name: "prochain", description: "Le cours en cours ou le prochain cours", ...GUILD, options: [classe] },
  { name: "partiels", description: "Les prochains partiels et le compte à rebours", ...GUILD, options: [classe] },
  { name: "salles-libres", description: "Les salles libres maintenant (ou à une heure donnée)", ...GUILD, options: [
    { type: 3, name: "heure", description: "Ex : 14h, 14:30 (aujourd'hui)", required: false }] },
  { name: "me-rappeler", description: "Recevoir les rappels de cours en message privé", ...GUILD, options: [
    { type: 4, name: "delai", description: "Minutes avant chaque cours (0 = arrêter)", required: true, min_value: 0, max_value: 240 },
    { type: 3, name: "exclure", description: "Cours à ignorer, séparés par des virgules (ex : japonais, espagnol)", required: false },
    classe] },
  { name: "statut", description: "État du bot sur ce serveur : mise à jour de l'EDT, prochains envois", ...GUILD },
  { name: "aide", description: "Comment utiliser le bot", ...GUILD },
  { name: "admin-classe", description: "(Propriétaire du bot) Gérer les classes proposées dans /setup", default_member_permissions: String(1 << 3), ...GUILD, options: [
    { type: 1, name: "ajouter", description: "Ajouter ou mettre à jour une classe", options: [
      { type: 3, name: "nom", description: "Nom affiché (ex : GTECH 2)", required: true, max_length: 60 },
      { type: 3, name: "lien", description: "Lien iCal de la classe", required: true },
      { type: 3, name: "site", description: "Lien de la page EDT (optionnel)", required: false }] },
    { type: 1, name: "retirer", description: "Retirer une classe de la liste", options: [
      { type: 3, name: "nom", description: "Nom de la classe", required: true }] },
    { type: 1, name: "liste", description: "Voir les classes proposées" }] },
];
