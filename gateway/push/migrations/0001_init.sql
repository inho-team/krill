CREATE TABLE handles (
  handle TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  token TEXT NOT NULL,
  daemon_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(token, daemon_key)
);

CREATE TABLE nonces (
  nonce TEXT PRIMARY KEY,
  seen_at INTEGER NOT NULL
);

CREATE TABLE counters (
  key TEXT PRIMARY KEY,
  window INTEGER NOT NULL,
  count INTEGER NOT NULL
);

CREATE INDEX nonces_by_seen_at ON nonces(seen_at);
CREATE INDEX counters_by_window ON counters(window);
