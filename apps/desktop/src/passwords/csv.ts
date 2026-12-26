// Reads CSV exported by other password managers. Ported and shortened from orca's browser-password-csv-import.ts.
import { PASSWORD_CSV_BYTES, type PasswordRow } from '@pitter/protocol'
import { VaultError, webOrigin } from './vault.js'

const MAX_ROWS = 3000
const MAX_URL = 2048
const MAX_TEXT = 1000
/** Column names of Chrome, Edge, Firefox, Safari, 1Password, Bitwarden, LastPass, Dashlane, and Proton Pass. Earlier ones win. */
const NAMES = {
  url: ['url', 'website', 'origin', 'hostname', 'login_uri', 'login url'],
  username: ['username', 'user', 'login', 'account', 'login_username', 'email'],
  password: ['password', 'login_password'],
  note: ['note', 'notes', 'comment', 'comments', 'extra'],
}

/** A line with text after a closing quote is null. If line boundaries cannot be determined, everything is discarded. */
function records(text: string): (string[] | null)[] {
  const out: (string[] | null)[] = []
  let row: string[] = []
  let cell = ''
  let bad = false
  const endRow = () => {
    row.push(cell)
    if (bad || row.length > 1 || row[0] !== '') out.push(bad ? null : row)
    row = []
    cell = ''
    bad = false
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (c === '"' && cell === '') {
      let end = i + 1
      for (; ; end += 2) {
        end = text.indexOf('"', end)
        if (end < 0) throw new VaultError('csv_broken')
        if (text[end + 1] !== '"') break
      }
      cell = text.slice(i + 1, end).replaceAll('""', '"')
      i = end
      while (text[i + 1] === ' ' || text[i + 1] === '\t') i++
      if (i + 1 < text.length && !',\r\n'.includes(text[i + 1]!)) {
        if (/[\r\n]/.test(cell)) throw new VaultError('csv_broken')
        bad = true
      }
    } else if (c === ',') {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      endRow()
      if (c === '\r' && text[i + 1] === '\n') i++
    } else cell += c
  }
  if (cell || row.length || bad) endRow()
  return out
}

/** Bitwarden and Proton Pass join several addresses with commas. Uses only the first complete web address and discards ambiguous ones. */
function firstUrl(cell: string): string {
  if (!cell.includes(',')) return cell
  for (const part of cell.split(/,(?=\s*[a-z][a-z\d+.-]*:)|,\s+/i)) {
    const url = part.trim().replace(/,+$/, '')
    // A comma in the path is fine, but in or before the host it is unclear which site it is.
    const host = /^https?:\/\/([^/?#\\]*)/i.exec(url)?.[1]
    if (host && !/[,@%]/.test(host) && webOrigin(url)) return url
  }
  return ''
}

export function parseCsv(raw: string): { rows: PasswordRow[]; invalid: number } {
  if (Buffer.byteLength(raw) > PASSWORD_CSV_BYTES) throw new VaultError('csv_large')
  const [head, ...body] = records(raw.replace(/^\uFEFF/, ''))
  const names = (head ?? []).map((h) => h.trim().toLowerCase())
  const at = (all: string[]) => names.indexOf(all.find((n) => names.includes(n)) ?? '\0')
  const [url, username, password, note] = [at(NAMES.url), at(NAMES.username), at(NAMES.password), at(NAMES.note)]
  if (url < 0 || username < 0 || password < 0) throw new VaultError('csv_columns')
  if (body.length > MAX_ROWS) throw new VaultError('csv_rows')
  // Proton Pass leaves the username empty when login uses only an email.
  const email = names.indexOf('email')
  const rows: PasswordRow[] = []
  let invalid = 0
  for (const r of body) {
    const row = r && {
      url: firstUrl((r[url] ?? '').trim()),
      username: r[username] || r[email] || '',
      password: r[password] ?? '',
      note: r[note] ?? '',
    }
    if (!row || row.url.length > MAX_URL || [row.username, row.password, row.note].some((t) => t.length > MAX_TEXT))
      invalid++
    else rows.push(row)
  }
  return { rows, invalid }
}
