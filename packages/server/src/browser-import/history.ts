// 다른 브라우저의 방문 기록을 읽는다. orca의 foreign-sqlite-readers/readers/browser-history.ts를 줄여 썼다.
import { join } from 'node:path'
import type { BrowserVisit } from '@pitter/protocol'
import { readCopy } from './snapshot.js'
import { safariHistory, type Source, type SourceProfile } from './sources.js'

const FROM = {
  chromium: {
    path: (dir: string) => join(dir, 'History'),
    // 1601년부터 센 마이크로초.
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
    // 2001년부터 센 초.
    sql: `WITH top AS MATERIALIZED (
        SELECT i.id, i.url, i.visit_count, MAX(v.visit_time) AS last FROM history_items i
        JOIN history_visits v ON v.history_item = i.id GROUP BY i.id ORDER BY last DESC LIMIT ?)
      SELECT url, visit_count AS count, CAST((last + 978307200) * 1000 AS INTEGER) AS at,
        (SELECT title FROM history_visits WHERE history_item = top.id AND title != '' ORDER BY visit_time DESC LIMIT 1)
        AS title FROM top ORDER BY last DESC`,
  },
}

/** 최근 것부터 limit개까지. */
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
        // 시계가 틀려 앞날로 적힌 것이 늘 맨 위에 남지 않게 한다.
        at: Math.min(Number(r.at) || 0, Date.now()),
        count: Math.min(Math.max(1, Number(r.count) || 1), 100_000),
      })),
  )
}
