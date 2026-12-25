// 크로미엄 브라우저에 저장된 비밀번호를 읽는다. orca의 browser-password-chromium-import.ts에서 옮겨 줄여 썼다.
// 값은 로그와 오류에 담지 않는다.
import { join } from 'node:path'
import type { PasswordRow } from '@pitter/protocol'
import { chromiumKey, columnsOf, openChromium } from './cookies.js'
import { ImportError } from './error.js'
import { readCopy } from './snapshot.js'
import { firstFile, type Source, type SourceProfile } from './sources.js'

/** 두 번째는 구글 계정에 저장한 것이다. */
const FILES = ['Login Data', 'Login Data For Account']
/** 웹 양식의 로그인. 다른 것은 HTTP 인증이다. */
const HTML_FORM = 0

type Sealed = Omit<PasswordRow, 'password'> & { sealed: Buffer }

/** 형식 24부터 쿠키에 붙는 해시가 비밀번호에는 없다. */
const NO_HASH = 0

function read(path: string): Promise<Sealed[]> {
  return readCopy(path, (db) => {
    const has = columnsOf(db, 'logins')
    const or = (name: string, other: number) => (has.has(name) ? name : `${other}`)
    return db
      .prepare(
        `SELECT origin_url, username_value, password_value, CAST(${or('date_created', 0)} AS TEXT) AS created FROM logins
          WHERE ${or('blacklisted_by_user', 0)} = 0 AND ${or('scheme', HTML_FORM)} = ${HTML_FORM}`,
      )
      .all()
      .flatMap((r) => {
        // 빈 값은 구글 로그인처럼 비밀번호가 없는 것이다.
        if (!(r.password_value instanceof Uint8Array) || !r.password_value.length) return []
        const createdAt = Number(r.created) / 1000 - 11_644_473_600_000
        return [
          {
            url: String(r.origin_url),
            username: String(r.username_value ?? ''),
            sealed: Buffer.from(r.password_value),
            ...(createdAt > 0 ? { createdAt: Math.round(createdAt) } : {}),
          },
        ]
      })
  })
}

/** locked는 풀지 못한 수다. */
export async function readPasswords(
  s: Source,
  p: SourceProfile,
  secret: (service: string, account: string) => Promise<string>,
): Promise<{ rows: PasswordRow[]; locked: number }> {
  if (s.kind !== 'chromium' || !s.key) throw new ImportError('empty')
  const paths = await Promise.all(FILES.map((f) => firstFile(join(p.dir, f))))
  const found = (await Promise.all(paths.map((path) => (path ? read(path) : [])))).flat()
  if (!found.length) throw new ImportError('empty')
  const key = chromiumKey(
    await secret(s.key.service, s.key.account).catch(() => {
      throw new ImportError('no_key')
    }),
  )
  const rows = new Map<string, PasswordRow>()
  let locked = 0
  for (const { sealed, ...row } of found) {
    const password = openChromium(sealed, key, '', NO_HASH)
    if (password === undefined) locked++
    // 같은 로그인이 두 파일에 함께 있기도 하다.
    else rows.set(JSON.stringify([row.url, row.username, password]), { ...row, password })
  }
  return { rows: [...rows.values()], locked }
}
