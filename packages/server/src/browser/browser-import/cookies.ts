// Reads cookies of other browsers. Adapted and shortened from orca's browser/cookies/{sources,chromium}.
// Values are left out of logs and errors.
import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { ImportedCookie } from '../browser-host.js'
import { siteOf } from '../browser-site.js'
import { ImportError } from './error.js'
import { unpackMozLz4 } from './lz4.js'
import { readCopy } from './snapshot.js'
import { chromiumCookies, firstFile, safariCookies, type Source, type SourceProfile } from './sources.js'

/** Cookies read, and the number left out because they cannot be moved. locked is the number that could not be decrypted. */
export type CookieRead = { cookies: ImportedCookie[]; skipped: number; locked: number }
/** Reads a cookie's value lazily. Just viewing the site list does not open the keychain. */
type Row = Omit<ImportedCookie, 'value'> & { value: string | (() => string | undefined); movable: boolean }

const SAME_SITE = ['no_restriction', 'lax', 'strict'] as const
const sameSiteOf = (n: unknown): NonNullable<ImportedCookie['sameSite']> => SAME_SITE[Number(n ?? -1)] ?? 'unspecified'
export const columnsOf = (db: DatabaseSync, table: string) =>
  new Set(
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((c) => String(c.name)),
  )

/** Cookies Google binds to a device. Moving them signs you out. */
const GOOGLE_BOUND = new Set(['SIDCC', '__Secure-1PSIDCC', '__Secure-3PSIDCC', '__Secure-STRP', 'AEC'])
const isBound = (c: { name: string; domain: string }) => GOOGLE_BOUND.has(c.name) && /(^|\.)google\.com$/.test(c.domain)

/** Names and values Chrome would refuse. */
function isBadPair(name: string, value: string): boolean {
  // eslint-disable-next-line no-control-regex
  const bad = /[\x00-\x1f\x7f;]|^[ \t]|[ \t]$/
  return (
    (!name && !value) ||
    name.includes('=') ||
    bad.test(name) ||
    bad.test(value) ||
    (!name && /^__(host|secure)-/i.test(value)) ||
    Buffer.byteLength(name) + Buffer.byteLength(value) > 4096
  )
}

/** The site of a cookie. None if the name is shared with others, such as `co.kr`. */
export function cookieSite(domain: string): string | undefined {
  const host = domain.replace(/^\./, '')
  // A name without a dot is a device at home or at work.
  return siteOf(`https://${host}`) ?? (/^[\w-]+$/.test(host) ? host.toLowerCase() : undefined)
}

// ── Chromium ──

export const chromiumKey = (secret: string) => pbkdf2Sync(secret, 'saltysalt', 1003, 16, 'sha1')

/** From storage format 24, the SHA-256 of the host precedes the value. If it does not match, it was decrypted with the wrong key. */
export function openChromium(sealed: Buffer, key: Buffer, host: string, schema: number): string | undefined {
  if (sealed.subarray(0, 3).toString('latin1') !== 'v10' || sealed.length < 19 || (sealed.length - 3) % 16)
    return undefined
  const d = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' ')).setAutoPadding(false)
  const raw = Buffer.concat([d.update(sealed.subarray(3)), d.final()])
  const pad = raw.at(-1)!
  if (pad < 1 || pad > 16 || raw.subarray(-pad).some((b) => b !== pad)) return undefined
  let plain = raw.subarray(0, -pad)
  const proven = schema >= 24
  if (proven) {
    if (!plain.subarray(0, 32).equals(createHash('sha256').update(host).digest())) return undefined
    plain = plain.subarray(32)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(plain)
  } catch {
    // If the key was confirmed by the hash, bytes that are not text are real values too.
    return proven ? plain.toString('latin1') : undefined
  }
}

/** Microseconds since 1601. */
const chromiumTime = (t: unknown) => Math.max(0, Number(t) / 1e6 - 11_644_473_600)

async function chromiumRows(dir: string, key: () => Buffer | undefined): Promise<Row[]> {
  const path = await chromiumCookies(dir)
  if (!path) throw new ImportError('empty')
  return readCopy(path, (db) => {
    const has = columnsOf(db, 'cookies')
    const schema = Number(db.prepare("SELECT value FROM meta WHERE key = 'version'").get()?.value ?? 0)
    const site = has.has('top_frame_site_key') ? 'top_frame_site_key' : "''"
    return db
      .prepare(
        `SELECT host_key, name, value, encrypted_value, path, is_secure, is_httponly, samesite,
          CAST(expires_utc AS TEXT) AS expires, ${site} AS part FROM cookies`,
      )
      .all()
      .map((r) => {
        const domain = String(r.host_key)
        const sealed = r.encrypted_value instanceof Uint8Array ? Buffer.from(r.encrypted_value) : Buffer.alloc(0)
        const expires = chromiumTime(r.expires)
        return {
          name: String(r.name),
          domain,
          path: String(r.path || '/'),
          secure: r.is_secure === 1,
          httpOnly: r.is_httponly === 1,
          sameSite: sameSiteOf(r.samesite),
          ...(expires > 0 ? { expirationDate: expires } : {}),
          movable: r.part === '',
          value: sealed.length
            ? () => {
                const k = key()
                return k && openChromium(sealed, k, domain, schema)
              }
            : String(r.value ?? ''),
        }
      })
  })
}

// ── Firefox ──

/** From Firefox 142, expiry is written in milliseconds. */
const firefoxTime = (t: unknown) => (Number(t) > 1e11 ? Number(t) / 1000 : Number(t) || 0)

/** undefined if it belongs to a container or private window, since it would overwrite my sign-in in the same place. */
export function firefoxPlace(raw: unknown): { part: string } | undefined {
  const attrs =
    typeof raw === 'string'
      ? Object.fromEntries(new URLSearchParams(raw.replace(/^\^/, '')))
      : ((raw ?? {}) as Record<string, unknown>)
  const { partitionKey, ...rest } = attrs
  if (Object.values(rest).some((v) => v && v !== '0')) return undefined
  return { part: typeof partitionKey === 'string' ? partitionKey : '' }
}

async function firefoxRows(dir: string): Promise<Row[]> {
  const path = await firstFile(join(dir, 'cookies.sqlite'))
  if (!path) throw new ImportError('empty')
  const row = (r: Record<string, unknown>, origin: unknown, httpOnly: boolean, expires: number): Row => ({
    name: String(r.name ?? ''),
    value: String(r.value ?? ''),
    domain: String(r.host ?? ''),
    path: String(r.path || '/'),
    secure: r.isSecure === 1 || r.secure === true,
    httpOnly,
    sameSite: sameSiteOf(r.sameSite ?? 0),
    ...(expires > 0 ? { expirationDate: expires } : {}),
    movable: firefoxPlace(origin)?.part === '',
  })
  const stored = await readCopy(path, (db) => {
    const has = columnsOf(db, 'moz_cookies')
    const origin = has.has('originAttributes') ? 'originAttributes' : "''"
    return db
      .prepare(
        `SELECT name, value, host, path, expiry, isSecure, isHttpOnly, sameSite, ${origin} AS origin FROM moz_cookies`,
      )
      .all()
      .map((r) => row(r, r.origin, r.isHttpOnly === 1, firefoxTime(r.expiry)))
  })
  // Session cookies are only in the restore file. Missing if the browser is not running.
  const live = await readFile(join(dir, 'sessionstore-backups', 'recovery.jsonlz4')).then(
    (f) => (JSON.parse(unpackMozLz4(f).toString('utf8')) as { cookies?: unknown }).cookies,
    () => undefined,
  )
  const session = (Array.isArray(live) ? live : [])
    .filter((c): c is Record<string, unknown> => typeof c?.host === 'string' && typeof c.value === 'string')
    .filter((c) => !Number(c.expiry) || firefoxTime(c.expiry) > Date.now() / 1000)
    .map((c) => row(c, c.originAttributes, c.httponly === true, 0))
  return [...session, ...stored]
}

// ── Safari ──

export function readBinaryCookies(file: Buffer): Row[] {
  if (file.subarray(0, 4).toString('latin1') !== 'cook') throw new ImportError('unreadable')
  const pages = file.readUInt32BE(4)
  let at = 8 + pages * 4
  const rows: Row[] = []
  for (let i = 0; i < pages; i++) {
    const size = file.readUInt32BE(8 + i * 4)
    const page = file.subarray(at, at + size)
    at += size
    if (page.length < 8 || page.readUInt32BE(0) !== 0x100) continue
    const count = page.readUInt32LE(4)
    for (let n = 0; n < count && 12 + n * 4 <= page.length; n++) {
      const row = binaryCookie(page.subarray(page.readUInt32LE(8 + n * 4)))
      if (row) rows.push(row)
    }
  }
  return rows
}

function binaryCookie(all: Buffer): Row | undefined {
  const size = all.length < 48 ? 0 : all.readUInt32LE(0)
  if (size < 48 || size > all.length) return undefined
  const b = all.subarray(0, size)
  const str = (offsetAt: number) => {
    const from = b.readUInt32LE(offsetAt)
    const end = b.indexOf(0, from)
    return from < size && end >= 0 ? b.toString('utf8', from, end) : undefined
  }
  const flags = b.readUInt32LE(8)
  const [domain, name, path, value] = [str(16), str(20), str(24), str(28)]
  if (!domain || !name || path === undefined || value === undefined) return undefined
  // Seconds since 2001.
  const expires = b.readDoubleLE(40)
  return {
    name,
    value,
    domain,
    path: path || '/',
    secure: (flags & 1) !== 0,
    httpOnly: (flags & 4) !== 0,
    sameSite: (['no_restriction', 'lax', 'unspecified', 'strict'] as const)[(flags >> 3) & 3]!,
    ...(expires > 0 ? { expirationDate: Math.round(expires + 978_307_200) } : {}),
    movable: true,
  }
}

async function safariRows(home: string): Promise<Row[]> {
  let last: unknown
  for (const path of safariCookies(home))
    try {
      return readBinaryCookies(await readFile(path))
    } catch (e) {
      // Do not report "missing" when it could not be read for lack of permission.
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') last ??= e
    }
  throw last ?? new ImportError('empty')
}

// ── Shared ──

const rowsOf = (s: Source, p: SourceProfile, key: () => Buffer | undefined) =>
  s.kind === 'chromium' ? chromiumRows(p.dir, key) : s.kind === 'firefox' ? firefoxRows(p.dir) : safariRows(p.dir)

const isLive = (c: { expirationDate?: number }) =>
  c.expirationDate === undefined || c.expirationDate > Date.now() / 1000

/** Sites with cookies and their counts, most first. Does not open the keychain. */
export async function listSites(s: Source, p: SourceProfile): Promise<{ site: string; cookies: number }[]> {
  const counts = new Map<string, number>()
  for (const r of await rowsOf(s, p, () => undefined)) {
    const site = r.movable && isLive(r) && !isBound(r) ? cookieSite(r.domain) : undefined
    if (site) counts.set(site, (counts.get(site) ?? 0) + 1)
  }
  return [...counts]
    .map(([site, cookies]) => ({ site, cookies }))
    .sort((a, b) => b.cookies - a.cookies || a.site.localeCompare(b.site))
}

/** With sites, reads only those sites. */
export async function readCookies(
  s: Source,
  p: SourceProfile,
  secret: (service: string, account: string) => Promise<string>,
  sites?: string[],
): Promise<CookieRead> {
  const wanted = sites && new Set(sites)
  let key: Buffer | undefined
  const rows = (await rowsOf(s, p, () => key)).filter((r) => !wanted || wanted.has(cookieSite(r.domain) ?? ''))
  if (s.key && rows.some((r) => typeof r.value === 'function'))
    key = chromiumKey(
      await secret(s.key.service, s.key.account).catch(() => {
        throw new ImportError('no_key')
      }),
    )
  return sift(rows)
}

function sift(rows: Row[]): CookieRead {
  const out: CookieRead = { cookies: [], skipped: 0, locked: 0 }
  // For the same place, keep only the later one.
  const kept = new Map<string, ImportedCookie>()
  for (const { movable, value: raw, ...c } of rows) {
    if (!isLive(c)) continue
    if (!movable || isBound(c) || !cookieSite(c.domain)) {
      out.skipped++
      continue
    }
    const value = typeof raw === 'string' ? raw : raw()
    if (value === undefined) out.locked++
    else if (isBadPair(c.name, value)) out.skipped++
    else {
      const host = c.name.startsWith('__Host-')
      const made: ImportedCookie = {
        ...c,
        value,
        ...(host ? { path: '/' } : {}),
        ...(host || !c.domain.startsWith('.') ? { hostOnly: true } : {}),
        // Chrome does not accept SameSite=None that is not Secure.
        sameSite: c.sameSite === 'no_restriction' && !c.secure ? 'unspecified' : c.sameSite,
      }
      kept.set(JSON.stringify([made.domain, made.path, made.name]), made)
    }
  }
  out.cookies = [...kept.values()]
  return out
}

/** Cookie files (JSON exported by extensions, Puppeteer or Playwright). */
export function parseCookieFile(text: string): CookieRead {
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new ImportError('bad_file')
  }
  const list = Array.isArray(raw) ? raw : (raw as { cookies?: unknown } | null)?.cookies
  if (!Array.isArray(list)) throw new ImportError('bad_file')
  let bad = 0
  const rows = (list as (Record<string, unknown> | null)[]).flatMap((c): Row[] => {
    if (
      !c ||
      typeof c.domain !== 'string' ||
      !c.domain.trim() ||
      typeof c.name !== 'string' ||
      typeof c.value !== 'string'
    ) {
      bad++
      return []
    }
    const domain = c.domain.trim()
    const same = String(c.sameSite ?? '').toLowerCase()
    const expires =
      c.session === true ? undefined : [c.expirationDate, c.expires].find((n) => typeof n === 'number' && n >= 0)
    return [
      {
        name: c.name,
        value: c.value,
        // Even when exported without the dot, a cookie with hostOnly false is used for subdomains too.
        domain: c.hostOnly === false && !domain.startsWith('.') ? `.${domain}` : domain,
        path: typeof c.path === 'string' && c.path ? c.path : '/',
        secure: c.secure === true || c.secure === 1,
        httpOnly: c.httpOnly === true || c.httpOnly === 1,
        sameSite: same === 'none' ? 'no_restriction' : (SAME_SITE.find((s) => s === same) ?? 'unspecified'),
        ...(expires === undefined ? {} : { expirationDate: expires as number }),
        movable: c.partitionKey === undefined && c.partitionKeyOpaque !== true,
      },
    ]
  })
  if (!rows.length) throw new ImportError(list.length ? 'bad_file' : 'empty')
  const read = sift(rows)
  return { ...read, skipped: read.skipped + bad }
}
