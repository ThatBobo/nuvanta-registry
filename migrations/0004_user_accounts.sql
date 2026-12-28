-- User accounts and package ownership for the Nuvanta Registry.
CREATE TABLE IF NOT EXISTS registry_users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  age_confirmed_at TEXT NOT NULL,
  guardian_approval_attested_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS registry_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES registry_users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_registry_sessions_user
  ON registry_sessions(user_id);

CREATE INDEX IF NOT EXISTS idx_registry_sessions_expiry
  ON registry_sessions(expires_at_ms);

ALTER TABLE registry_tokens ADD COLUMN user_id TEXT REFERENCES registry_users(id);
ALTER TABLE packages ADD COLUMN owner_user_id TEXT REFERENCES registry_users(id);
CREATE INDEX IF NOT EXISTS idx_packages_owner
  ON packages(owner_user_id);
