export async function reserveSend(db: D1Database, handle: string, key: string, now: number): Promise<boolean> {
  const window = Math.floor(now / 3600);
  // Admit both reservations together so a rejected handle cannot consume the daemon quota.
  const [, reservation] = await db.batch([
    db.prepare("DELETE FROM counters WHERE window < ?").bind(window),
    db.prepare(`
      WITH limits(key, maximum) AS (VALUES (?1, 30), (?2, 120))
      INSERT INTO counters (key, window, count)
      SELECT key, ?3, 1 FROM limits
      WHERE NOT EXISTS (
        SELECT 1 FROM limits JOIN counters USING (key)
        WHERE counters.window > ?3 OR (counters.window = ?3 AND counters.count >= limits.maximum)
      )
      ON CONFLICT(key) DO UPDATE SET
        window = excluded.window,
        count = CASE WHEN counters.window = excluded.window THEN counters.count + 1 ELSE 1 END
    `).bind(`handle:${handle}`, `daemon:${key}`, window),
  ]);
  return reservation.meta.changes === 2;
}
