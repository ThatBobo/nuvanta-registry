-- Account email verification and password reset tokens.
ALTER TABLE registry_users ADD COLUMN email TEXT;
ALTER TABLE registry_users ADD COLUMN email_verified_at TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_registry_users_email
  ON registry_users(email COLLATE NOCASE) WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS registry_email_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('verify_email', 'password_reset')),
  expires_at_ms INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES registry_users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_registry_email_tokens_user_kind
  ON registry_email_tokens(user_id, kind, created_at);
CREATE INDEX IF NOT EXISTS idx_registry_email_tokens_expiry
  ON registry_email_tokens(expires_at_ms);
