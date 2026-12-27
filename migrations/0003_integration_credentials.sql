CREATE TABLE integration_credentials (
  provider TEXT PRIMARY KEY CHECK (provider IN ('resend')),
  key_version INTEGER NOT NULL CHECK (key_version >= 1),
  ciphertext TEXT NOT NULL CHECK (length(ciphertext) > 0),
  iv TEXT NOT NULL CHECK (length(iv) > 0),
  updated_by TEXT REFERENCES users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
