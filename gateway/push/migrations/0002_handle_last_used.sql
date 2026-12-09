ALTER TABLE handles ADD COLUMN last_used_at INTEGER NOT NULL DEFAULT 0;
UPDATE handles SET last_used_at = created_at;
CREATE INDEX handles_by_last_used_at ON handles(last_used_at);
