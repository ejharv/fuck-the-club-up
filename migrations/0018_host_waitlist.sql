-- People who want to host their own nights once that opens up.
-- The email is encrypted (AES-GCM, site secret); email_hash only stops duplicate sign-ups.
CREATE TABLE IF NOT EXISTS host_waitlist (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  email_enc   TEXT NOT NULL,
  email_hash  TEXT NOT NULL UNIQUE,
  city        TEXT,
  plans       TEXT,
  created_at  TEXT NOT NULL
);
