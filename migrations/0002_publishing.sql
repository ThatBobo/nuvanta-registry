-- Nuvanta Registry publishing support
CREATE TABLE IF NOT EXISTS registry_tokens (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at TEXT,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_registry_tokens_active
  ON registry_tokens (revoked_at, created_at);

ALTER TABLE package_versions ADD COLUMN integrity TEXT;
ALTER TABLE package_versions ADD COLUMN size_bytes INTEGER;
