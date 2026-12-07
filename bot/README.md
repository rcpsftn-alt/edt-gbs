# 📅 Bot EDT — version publique (Cloudflare Workers)

Chaque classe ajoute le bot sur **son** serveur Discord et choisit avec `/setup` :
- **sa classe** dans la liste (ou **son propre lien iCal**),
- **le rôle à ping** pour les rappels,
- **le salon** où le bot écrit.

Le bot tourne sur Cloudflare (gratuit, 24h/24, même PC éteint) et se met à jour tout seul à chaque push dans `bot/`.

## Ce que fait le bot

| Automatique (dans le salon choisi) | Commandes |
|---|---|
| ☀️ Programme du jour (7h) | `/edt` aujourd'hui, demain, semaine |
| ⏰ Rappel 1h avant le 1er cours, 15 min avant les suivants (avec ping) | `/prochain` cours en cours + barre de progression |
| 📊 Barre de progression mise à jour toutes les 5 min pendant le cours | `/partiels` compte à rebours |
| 📚 Partiels J-7 / J-3 / J-1 (avec ping) | `/salles-libres` maintenant ou à une heure |
| 📢 Alerte quand l'EDT change | `/me-rappeler` rappels en message privé |
| 🗓️ Récap de la semaine le dimanche à 20h | `/statut` dernière mise à jour, prochains envois |
| 📅 Événements Discord pour les partiels et soutenances | `/config` tous les réglages (admins) |

Réglages par serveur (`/config`) : délais des rappels, heure du programme du jour (ou désactivé), cours à ignorer (ex : LV2 que la classe ne suit pas), chaque fonction activable/désactivable, salon de logs où le bot signale ses erreurs, changement de salon ou de rôle. Un serveur peut suivre plusieurs classes (une par salon).

## Mise en route (une seule fois)

### 1. Discord — créer l'application
1. https://discord.com/developers/applications → **New Application** (ex : « EDT GBS »).
2. Onglet **General Information** : copie **Application ID** et **Public Key**.
3. Onglet **Bot** : **Reset Token** → copie le jeton (il ne s'affiche qu'une fois). Laisse les « Privileged Gateway Intents » désactivés : le bot n'en a pas besoin.

### 2. Cloudflare — compte et jeton
1. Crée un compte gratuit sur https://dash.cloudflare.com, puis ouvre **Workers & Pages** une fois (ça crée ton sous-domaine `….workers.dev`).
2. Copie ton **Account ID** (colonne de droite de la page Workers & Pages).
3. **My Profile → API Tokens → Create Token → modèle « Edit Cloudflare Workers »**, ajoute la permission **Account → D1 → Edit**, puis crée le jeton et copie-le.

### 3. GitHub — les secrets
Dans le dépôt : **Settings → Secrets and variables → Actions → New repository secret** :

| Nom | Valeur |
|---|---|
| `CLOUDFLARE_API_TOKEN` | le jeton Cloudflare |
| `CLOUDFLARE_ACCOUNT_ID` | l'Account ID |
| `DISCORD_APP_ID` | l'Application ID |
| `DISCORD_PUBLIC_KEY` | la Public Key |
| `DISCORD_BOT_TOKEN` | le jeton du bot |
| `DISCORD_OWNER_ID` | ton identifiant Discord (Paramètres → Avancés → Mode développeur, puis clic droit sur ton nom → Copier l'identifiant) |

Les classes déjà configurées (`ICAL`, `ICAL_1` … `ICAL_20`, `ICAL_ALL`, noms dans `classes/noms.json`) sont reprises automatiquement dans la liste de `/setup`.

### 4. Déployer
**Actions → Bot Discord (Cloudflare) → Run workflow.** Le résumé du run affiche l'**Interactions Endpoint URL** et le **lien d'invitation**.

### 5. Brancher Discord sur le bot
Developer Portal → **General Information → Interactions Endpoint URL** → colle `https://edt-bot.<ton-sous-domaine>.workers.dev/interactions` → **Save**. (Discord vérifie tout de suite que le bot répond.)

### 6. Inviter le bot
Ouvre le lien d'invitation (`…workers.dev/invite`), choisis le serveur, puis lance `/setup` sur le serveur.

## Ajouter une classe à la liste
- `/admin-classe ajouter nom:GTECH 3 lien:https://…` (réservé à `DISCORD_OWNER_ID`), ou
- un nouveau secret `ICAL_4` + son nom dans `classes/noms.json`, puis relancer le déploiement.

## Sécurité et vie privée
- Les liens iCal sont **chiffrés** dans la base (AES-GCM) et ne sont jamais réaffichés en entier.
- Seuls les membres avec la permission **Gérer le serveur** peuvent configurer le bot.
- Les réponses aux commandes des élèves ne sont visibles que par eux.
- Demande l'accord de l'école avant d'ouvrir le bot à toutes les classes.

## Limites de l'offre gratuite Cloudflare
100 000 requêtes/jour et 10 ms de calcul par passage : environ **50 serveurs** sans souci (0,1 ms par serveur et par minute). Au-delà, l'offre Workers Paid (5 $/mois) lève la limite.

## Développement
```bash
npm test            # tests locaux (Node 22, D1 simulée)
npx wrangler dev    # lancer le Worker en local
```
