// Reads passwords saved in Chromium browsers. Adapted and shortened from orca's browser-password-chromium-import.ts.
// Values are left out of logs and errors.
import { join } from 'node:path'
import type { PasswordRow } from '@pitter/protocol'
import { chromiumKey, columnsOf, openChromium } from './cookies.js'
import { ImportError } from './error.js'
import { readCopy } from './snapshot.js'
import { firstFile, type Source, type SourceProfile } from './sources.js'

/** The second holds the ones saved to a Google account. */
const FILES = ['Login Data', 'Login Data For Account']
/** Sign-ins from web forms. The others are HTTP authentication. */
const HTML_FORM = 0

type Sealed = Omit<PasswordRow, 'password'> & { sealed: Buffer }

/** Passwords do not have the hash that cookies carry from format 24. */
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
        // An empty value means there is no password, as with Google sign-in.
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

/** locked is the number that could not be decrypted. */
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
    // The same sign-in may be in both files.
    else rows.set(JSON.stringify([row.url, row.username, password]), { ...row, password })
  }
  return { rows: [...rows.values()], locked }
}
