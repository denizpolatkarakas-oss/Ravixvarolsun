-- RAVİX VAROLSUN ! — Webhook Entegrasyonu Migrasyonu

CREATE TABLE IF NOT EXISTS webhooks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  label TEXT NOT NULL,
  discord_webhook_id TEXT NOT NULL,
  webhook_url_encrypted TEXT NOT NULL,
  masked_url TEXT NOT NULL,
  guild_id TEXT NOT NULL,
  guild_name TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  channel_name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_webhooks_user_id ON webhooks(user_id);
CREATE INDEX IF NOT EXISTS idx_webhooks_user_guild_channel ON webhooks(user_id, guild_id, channel_id);

ALTER TABLE automations ADD COLUMN webhook_id TEXT REFERENCES webhooks(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_automations_webhook_id ON automations(webhook_id);
