// Reads the visit history of other browsers. Shortened from orca's foreign-sqlite-readers/readers/browser-history.ts.
import { join } from 'node:path'
import type { BrowserVisit } from '@pitter/protocol'
import { readCopy } from './snapshot.js'
import { safariHistory, type Source, type SourceProfile } from './sources.js'

const FROM = {
  chromium: {
    path: (dir: string) => join(dir, 'History'),
    // Microseconds since 1601.
    sql: `SELECT url, title, visit_count AS count, last_visit_time / 1000 - 11644473600000 AS at FROM urls
      WHERE hidden = 0 AND visit_count > 0 AND last_visit_time > 0 ORDER BY last_visit_time DESC LIMIT ?`,
  },
  firefox: {
    path: (dir: string) => join(dir, 'places.sqlite'),
    sql: `SELECT url, title, visit_count AS count, last_visit_date / 1000 AS at FROM moz_places
      WHERE hidden = 0 AND visit_count > 0 AND last_visit_date > 0 ORDER BY last_visit_date DESC LIMIT ?`,
  },
  safari: {
    path: safariHistory,
    // Seconds since 2001.
    sql: `WITH top AS MATERIALIZED (
        SELECT i.id, i.url, i.visit_count, MAX(v.visit_time) AS last FROM history_items i
        JOIN history_visits v ON v.history_item = i.id GROUP BY i.id ORDER BY last DESC LIMIT ?)
      SELECT url, visit_count AS count, CAST((last + 978307200) * 1000 AS INTEGER) AS at,
        (SELECT title FROM history_visits WHERE history_item = top.id AND title != '' ORDER BY visit_time DESC LIMIT 1)
        AS title FROM top ORDER BY last DESC`,
  },
}

/** Up to limit entries, most recent first. */
export function readHistory(s: Source, p: SourceProfile, limit: number): Promise<BrowserVisit[]> {
  const { path, sql } = FROM[s.kind]
  return readCopy(path(p.dir), (db) =>
    db
      .prepare(sql)
      .all(limit)
      .map((r) => ({
        url: String(r.url ?? ''),
        title: String(r.title ?? '')
          .trim()
          .slice(0, 500),
        // Keep entries dated in the future by a wrong clock from always staying on top.
        at: Math.min(Number(r.at) || 0, Date.now()),
        count: Math.min(Math.max(1, Number(r.count) || 1), 100_000),
      })),
  )
}
