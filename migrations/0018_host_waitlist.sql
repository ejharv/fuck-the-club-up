-- People who want to host their own nights once that opens up.
-- The email is encrypted (AES-GCM, site secret); email_hash only stops duplicate sign-ups.
CREATE TABLE IF NOT EXISTS host_waitlist (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  email_enc   TEXT NOT NULL,
  email_hash  TEXT NOT NULL UNIQUE,
  city        TEXT,
  plans       TEXT,
  source      TEXT,                 -- 'host-page' or 'party' (signed up from a party link)
  device_id   TEXT,                 -- the anonymous party-link device, so the prompt stops showing
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS host_waitlist_device ON host_waitlist (device_id);
