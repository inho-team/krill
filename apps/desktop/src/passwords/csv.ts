// 다른 비밀번호 관리자가 내보낸 CSV를 읽는다. orca의 browser-password-csv-import.ts에서 옮겨 줄여 썼다.
import { PASSWORD_CSV_BYTES, type PasswordRow } from '@pitter/protocol'
import { VaultError, webOrigin } from './vault.js'

const MAX_ROWS = 3000
const MAX_URL = 2048
const MAX_TEXT = 1000
/** 크롬, 엣지, Firefox, Safari, 1Password, Bitwarden, LastPass, Dashlane, Proton Pass의 열 이름. 앞의 것이 먼저다. */
const NAMES = {
  url: ['url', 'website', 'origin', 'hostname', 'login_uri', 'login url'],
  username: ['username', 'user', 'login', 'account', 'login_username', 'email'],
  password: ['password', 'login_password'],
  note: ['note', 'notes', 'comment', 'comments', 'extra'],
}

/** 닫는 따옴표 뒤에 글이 있는 줄은 null이다. 어디까지가 한 줄인지 알 수 없으면 모두 버린다. */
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

/** Bitwarden과 Proton Pass는 주소 여러 개를 쉼표로 잇는다. 온전한 첫 웹 주소만 쓰고, 애매하면 버린다. */
function firstUrl(cell: string): string {
  if (!cell.includes(',')) return cell
  for (const part of cell.split(/,(?=\s*[a-z][a-z\d+.-]*:)|,\s+/i)) {
    const url = part.trim().replace(/,+$/, '')
    // 쉼표가 경로에 있는 것은 괜찮지만, 호스트나 그 앞에 있으면 어느 사이트인지 알 수 없다.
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
  // Proton Pass는 이메일로만 로그인하면 아이디를 비워 둔다.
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
