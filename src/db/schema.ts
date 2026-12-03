const SHARED = `
CREATE TABLE IF NOT EXISTS guilds (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT,
  owner_id TEXT,
  member_count INTEGER,
  joined_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  parent_id TEXT,
  topic TEXT,
  position INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS threads (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  parent_id TEXT NOT NULL,
  name TEXT NOT NULL,
  owner_id TEXT,
  created_at INTEGER,
  archived INTEGER NOT NULL DEFAULT 0,
  message_count INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  global_name TEXT,
  bot INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS members (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL,
  display_name TEXT,
  bot INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER,
  left_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  parent_channel_id TEXT,
  author_id TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  edited_at INTEGER,
  deleted_at INTEGER,
  reply_to_id TEXT,
  is_thread_starter INTEGER NOT NULL DEFAULT 0,
  author_bot INTEGER NOT NULL DEFAULT 0,
  webhook_id TEXT
);

CREATE TABLE IF NOT EXISTS reactions (
  message_id TEXT NOT NULL,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  parent_channel_id TEXT,
  user_id TEXT NOT NULL,
  emoji TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  removed_at INTEGER,
  PRIMARY KEY (message_id, user_id, emoji)
);

CREATE TABLE IF NOT EXISTS rules (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  dry_run INTEGER NOT NULL DEFAULT 1,
  trigger_type TEXT NOT NULL,
  pattern TEXT NOT NULL,
  case_sensitive INTEGER NOT NULL DEFAULT 0,
  whole_word INTEGER NOT NULL DEFAULT 0,
  response_mode TEXT NOT NULL,
  response_template TEXT,
  webhook_url TEXT,
  cooldown_seconds INTEGER NOT NULL DEFAULT 60,
  ignore_bots INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS channel_sync (
  channel_id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  backfilled_at INTEGER,
  message_count INTEGER NOT NULL DEFAULT 0,
  truncated INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS guild_sync (
  guild_id TEXT PRIMARY KEY,
  backfill_started_at INTEGER,
  backfill_finished_at INTEGER,
  messages_stored INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE INDEX IF NOT EXISTS idx_messages_guild_created ON messages (guild_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_channel_created ON messages (channel_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_parent_created ON messages (parent_channel_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_author ON messages (guild_id, author_id);
CREATE INDEX IF NOT EXISTS idx_reactions_guild_created ON reactions (guild_id, created_at);
CREATE INDEX IF NOT EXISTS idx_reactions_user ON reactions (guild_id, user_id);
CREATE INDEX IF NOT EXISTS idx_threads_parent ON threads (guild_id, parent_id);
CREATE INDEX IF NOT EXISTS idx_rules_guild ON rules (guild_id);
CREATE INDEX IF NOT EXISTS idx_members_guild ON members (guild_id);
CREATE INDEX IF NOT EXISTS idx_audit_guild ON audit_log (guild_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_rule ON audit_log (rule_id, channel_id, created_at);
`;

function statements(sql: string): string[] {
  return sql
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

const SQLITE_PREFIX = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  guild_id TEXT,
  channel_id TEXT,
  message_id TEXT,
  sent_message_id TEXT,
  action TEXT NOT NULL,
  rule_id TEXT,
  actor TEXT NOT NULL,
  dry_run INTEGER NOT NULL DEFAULT 0,
  success INTEGER NOT NULL DEFAULT 1,
  request_json TEXT,
  result_json TEXT,
  error TEXT
);
`;

const POSTGRES_PREFIX = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id BIGSERIAL PRIMARY KEY,
  created_at BIGINT NOT NULL,
  guild_id TEXT,
  channel_id TEXT,
  message_id TEXT,
  sent_message_id TEXT,
  action TEXT NOT NULL,
  rule_id TEXT,
  actor TEXT NOT NULL,
  dry_run INTEGER NOT NULL DEFAULT 0,
  success INTEGER NOT NULL DEFAULT 1,
  request_json TEXT,
  result_json TEXT,
  error TEXT
);
`;

export const SQLITE_STATEMENTS = statements(`${SQLITE_PREFIX}\n${SHARED}`);
export const POSTGRES_STATEMENTS = statements(`${POSTGRES_PREFIX}\n${SHARED}`);
export const SCHEMA_VERSION = 1;
