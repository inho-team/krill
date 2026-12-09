export async function reserveSend(db: D1Database, handle: string, key: string, nonce: string, now: number) {
  const window = Math.floor(now / 3600);
  // D1 batches are atomic. Reserve all quotas before writing a fresh nonce.
  const [, , replay, , insertion] = await db.batch([
    db.prepare("DELETE FROM counters WHERE window < ?").bind(window),
    db.prepare("DELETE FROM nonces WHERE seen_at < ?").bind(now - 600),
    db.prepare("SELECT nonce FROM nonces WHERE nonce = ?").bind(nonce),
    db.prepare(`
      WITH limits(key, maximum) AS (VALUES (?1, 30), (?2, 120), ('global', 5000))
      INSERT INTO counters (key, window, count)
      SELECT key, ?3, 1 FROM limits
      WHERE NOT EXISTS (
        SELECT 1 FROM limits JOIN counters USING (key)
        WHERE counters.window > ?3 OR (counters.window = ?3 AND counters.count >= limits.maximum)
      ) AND NOT EXISTS (SELECT 1 FROM nonces WHERE nonce = ?4)
      ON CONFLICT(key) DO UPDATE SET
        window = excluded.window,
        count = CASE WHEN counters.window = excluded.window THEN counters.count + 1 ELSE 1 END
    `).bind(`handle:${handle}`, `daemon:${key}`, window, nonce),
    db.prepare("INSERT INTO nonces (nonce, seen_at) SELECT ?, ? WHERE changes() = 3").bind(nonce, now),
    db.prepare("UPDATE handles SET last_used_at = MAX(last_used_at, ?) WHERE handle = ? AND changes() = 1")
      .bind(now, handle),
  ]);
  if (replay.results.length) return 409;
  return insertion.meta.changes === 1 ? null : 429;
}
