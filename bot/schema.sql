-- Base D1 du bot EDT (relancée à chaque déploiement : tout est en IF NOT EXISTS)
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,          -- empreinte du lien
  url TEXT NOT NULL,            -- lien iCal chiffré (AES-GCM)
  name TEXT,
  events TEXT,                  -- cours au format JSON
  hash TEXT,
  fetched_at INTEGER DEFAULT 0,
  ok INTEGER DEFAULT 1,
  error TEXT,
  fails INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS catalog (
  name TEXT PRIMARY KEY,        -- classe proposée dans /setup
  source_id TEXT NOT NULL,
  site TEXT
);
CREATE TABLE IF NOT EXISTS configs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  label TEXT,
  source_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  role_id TEXT,
  settings TEXT,
  created_by TEXT,
  created_at INTEGER
);
CREATE INDEX IF NOT EXISTS configs_guild ON configs(guild_id);
CREATE TABLE IF NOT EXISTS sent (
  config_id INTEGER NOT NULL,
  k TEXT NOT NULL,              -- type:cours:… (évite les doublons)
  at INTEGER,                   -- heure prévue de l'envoi
  channel_id TEXT,
  message_id TEXT,
  ev_uid TEXT,
  ev_start INTEGER,
  live INTEGER DEFAULT 0,       -- 1 = barre de progression à mettre à jour
  last_edit INTEGER DEFAULT 0,
  PRIMARY KEY (config_id, k)
);
CREATE INDEX IF NOT EXISTS sent_live ON sent(live);
CREATE INDEX IF NOT EXISTS sent_at ON sent(at);
CREATE TABLE IF NOT EXISTS subs (
  user_id TEXT NOT NULL,
  config_id INTEGER NOT NULL,
  delay INTEGER NOT NULL,
  exclude TEXT,
  dm_channel TEXT,
  PRIMARY KEY (user_id, config_id)
);
CREATE TABLE IF NOT EXISTS gevents (
  config_id INTEGER NOT NULL,
  ev_key TEXT NOT NULL,
  event_id TEXT,
  PRIMARY KEY (config_id, ev_key)
);
CREATE TABLE IF NOT EXISTS drafts (id TEXT PRIMARY KEY, data TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
