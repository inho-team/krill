// An IMAP server inside the test. It records every command and flags any that could change a mailbox.
import type { AddressInfo } from 'node:net'
import tls, { type TLSSocket } from 'node:tls'
import type { MailEndpoint } from '../src/reader.js'
import { testCert } from './test-cert.js'

export type FakePart =
  | { multipart: string; children: FakePart[] }
  | {
      type: string
      charset?: string
      /** Encoded header value, as it is on the wire. */
      name?: string
      id?: string
      disposition?: string
      body: Buffer
    }
export type FakeMessage = {
  uid: number
  at: Date
  unread?: boolean
  /** Raw header value. Encode it with `word`. */
  subject?: string
  fromName?: string
  from?: string
  body?: FakePart
}
export type FakeImapOptions = {
  password?: string
  /** Response code of a refused sign-in. */
  refusal?: string
  idle?: boolean
  /** Refuses text searches, as a service without them would. */
  noSearch?: boolean
  /** Never answers text searches. */
  hangSearch?: boolean
  /** Answers each piece of a message only after this many milliseconds. */
  bodyMs?: number
  /** Leaves the read-only mark out of the answer to EXAMINE. */
  writable?: boolean
}

export const word = (charset: string, bytes: Buffer) => `=?${charset}?B?${bytes.toString('base64')}?=`
export const text = (body: string, type = 'text/plain'): FakePart => ({
  type,
  charset: 'utf-8',
  body: Buffer.from(body),
})

const cert = testCert()
const ALLOWED =
  /^(CAPABILITY|ID|ENABLE|LOGIN|AUTHENTICATE|NAMESPACE|LIST|LSUB|EXAMINE|STATUS|NOOP|IDLE|COMPRESS|UNSELECT|LOGOUT|(UID )?(SEARCH|FETCH))\b/i

/** Kept, because a large file is asked for in hundreds of pieces. */
const encodings = new WeakMap<Buffer, Buffer>()
function encoded(b: Buffer): Buffer {
  const done = encodings.get(b) ?? Buffer.from(b.toString('base64').replace(/.{76}/g, '$&\r\n'))
  encodings.set(b, done)
  return done
}
const quoted = (s: string | undefined) => (s === undefined ? 'NIL' : `"${s.replace(/["\\]/g, '\\$&')}"`)
const mime = (p: Extract<FakePart, { type: string }>) =>
  `Content-Type: ${p.type}${p.charset ? `; charset=${p.charset}` : ''}\r\nContent-Transfer-Encoding: base64\r\n\r\n`

function structure(p: FakePart): string {
  if ('multipart' in p) return `(${p.children.map(structure).join('')} "${p.multipart}" ("BOUNDARY" "b") NIL NIL NIL)`
  const [type, sub] = p.type.split('/')
  const params = [p.charset && `"CHARSET" "${p.charset}"`, p.name && `"NAME" ${quoted(p.name)}`].filter(Boolean)
  const lines = type === 'text' ? ' 1' : ''
  const disposition = p.disposition
    ? `("${p.disposition}" ${p.name ? `("FILENAME" ${quoted(p.name)})` : 'NIL'})`
    : 'NIL'
  const id = p.id ? `"<${p.id}>"` : 'NIL'
  return `("${type}" "${sub}" ${params.length ? `(${params.join(' ')})` : 'NIL'} ${id} NIL "BASE64" ${encoded(p.body).length}${lines} NIL ${disposition} NIL NIL)`
}

function partAt(root: FakePart, path: string): Extract<FakePart, { type: string }> | undefined {
  let p: FakePart | undefined = root
  if (!('multipart' in root)) return path === 'TEXT' || path === 'HEADER' ? root : undefined
  for (const n of path.split('.')) p = p && 'multipart' in p ? p.children[Number(n) - 1] : undefined
  return p && !('multipart' in p) ? p : undefined
}

function inSet(set: string, n: number, last: number): boolean {
  return set.split(',').some((r) => {
    const [a, b = a] = r.split(':').map((x) => (x === '*' ? last : Number(x)))
    return n >= Math.min(a!, b!) && n <= Math.max(a!, b!)
  })
}

export type FakeImap = Awaited<ReturnType<typeof startFakeImap>>

export async function startFakeImap(messages: FakeMessage[] = [], options: FakeImapOptions = {}) {
  const box = { validity: 7, messages: [...messages] }
  const commands: string[] = []
  const violations: string[] = []
  const sockets = new Set<TLSSocket>()
  const idling = new Set<(line: string) => void>()
  /** News for connections that are not listening. It goes out with their next answer. */
  const waiting = new Map<TLSSocket, string>()
  const listeners = new Map<TLSSocket, (line: string) => void>()
  let logins = 0

  const server = tls.createServer({ key: cert.key, cert: cert.cert }, (s) => {
    sockets.add(s)
    s.on('error', () => {})
    const write = (b: string | Buffer) => void s.write(b as string, 'latin1')
    const caps = `IMAP4rev1 ${options.idle === false ? '' : 'IDLE '}ID UNSELECT`
    let buffer = Buffer.alloc(0)
    let held = ''
    let literal = 0
    let idle: string | undefined
    const tell = (line: string) => write(`${line}\r\n`)
    listeners.set(s, tell)
    s.on('close', () => {
      sockets.delete(s)
      listeners.delete(s)
      waiting.delete(s)
      idling.delete(tell)
    })
    write(`* OK [CAPABILITY ${caps}] ready\r\n`)
    s.on('data', (d) => {
      buffer = Buffer.concat([buffer, d])
      for (;;) {
        if (literal) {
          if (buffer.length < literal) return
          held += buffer.subarray(0, literal).toString('utf8')
          buffer = buffer.subarray(literal)
          literal = 0
        }
        const end = buffer.indexOf('\r\n')
        if (end < 0) return
        const line = held + buffer.subarray(0, end).toString('utf8')
        buffer = buffer.subarray(end + 2)
        held = ''
        const size = /\{(\d+)\}$/.exec(line)
        if (size) {
          held = line.slice(0, size.index)
          literal = Number(size[1])
          write('+ go\r\n')
        } else handle(line)
      }
    })

    function handle(line: string) {
      if (idle !== undefined) {
        idling.delete(tell)
        write(`${idle} OK done\r\n`)
        idle = undefined
        return
      }
      const space = line.indexOf(' ')
      const tag = line.slice(0, space)
      const rest = line.slice(space + 1)
      const command = rest.replace(/^UID /i, '').split(' ')[0]!.toUpperCase()
      const signIn = command === 'LOGIN'
      commands.push(signIn ? 'LOGIN' : rest)
      if (!ALLOWED.test(rest) || (command === 'FETCH' && /BODY\[|RFC822(?!\.SIZE)/i.test(rest)))
        violations.push(command)
      const ok = (before = '', code = '') => {
        write(`${before}${waiting.get(s) ?? ''}${tag} OK ${code}done\r\n`)
        waiting.delete(s)
      }
      if (signIn) {
        logins++
        const wrong =
          !rest.endsWith(` ${options.password ?? 'app-pass'}`) && !rest.endsWith(` "${options.password ?? 'app-pass'}"`)
        if (options.refusal || wrong)
          return write(`${tag} NO [${options.refusal ?? 'AUTHENTICATIONFAILED'}] refused\r\n`)
        return ok('', `[CAPABILITY ${caps}] `)
      }
      if (command === 'EXAMINE') {
        const { validity, messages: all } = box
        const head = `* FLAGS (\\Seen)\r\n* ${all.length} EXISTS\r\n* 0 RECENT\r\n* OK [UIDVALIDITY ${validity}] x\r\n* OK [UIDNEXT 99999] x\r\n`
        return ok(head, options.writable ? '' : '[READ-ONLY] ')
      }
      if (command === 'IDLE') {
        idle = tag
        idling.add(tell)
        return write('+ idling\r\n')
      }
      if (command === 'SEARCH') return search(rest, tag, ok)
      if (command === 'FETCH') {
        if (!options.bodyMs || !/BODY\.PEEK/.test(rest)) return fetch(rest, ok)
        return void setTimeout(() => !s.destroyed && fetch(rest, ok), options.bodyMs)
      }
      const answers: Record<string, string> = {
        LIST: '* LIST (\\HasNoChildren) "/" "INBOX"\r\n',
        LSUB: '* LSUB (\\HasNoChildren) "/" "INBOX"\r\n',
        CAPABILITY: `* CAPABILITY ${caps}\r\n`,
        NAMESPACE: '* NAMESPACE (("" "/")) NIL NIL\r\n',
      }
      ok(answers[command])
    }

    function search(rest: string, tag: string, ok: (before?: string) => void) {
      const wanted = / TEXT "?([^"]*?)"?$/.exec(rest)?.[1]
      if (wanted !== undefined && options.hangSearch) return
      if (wanted !== undefined && options.noSearch) return write(`${tag} NO search is not supported\r\n`)
      const since = / SINCE (\S+)/.exec(rest)?.[1]
      const found = box.messages.filter(
        (m) =>
          (!since || m.at.getTime() >= Date.parse(`${since} UTC`)) &&
          (!/ UNSEEN/.test(rest) || m.unread) &&
          (wanted === undefined || JSON.stringify(m).includes(wanted) || textOf(m.body).includes(wanted)),
      )
      ok(`* SEARCH${found.map((m) => ` ${m.uid}`).join('')}\r\n`)
    }

    function fetch(rest: string, ok: () => void) {
      const set = /FETCH (\S+)/i.exec(rest)![1]!
      box.messages.forEach((m, i) => {
        if (!inSet(set, m.uid, box.messages.at(-1)!.uid)) return
        const out: Buffer[] = []
        const add = (x: string | Buffer) => out.push(typeof x === 'string' ? Buffer.from(x, 'latin1') : x)
        const root = m.body ?? text('hello')
        add(`* ${i + 1} FETCH (UID ${m.uid}`)
        if (/FLAGS/.test(rest)) add(` FLAGS (${m.unread ? '' : '\\Seen'})`)
        if (/INTERNALDATE/.test(rest)) add(` INTERNALDATE "${internalDate(m.at)}"`)
        if (/ENVELOPE/.test(rest)) {
          const [user, host] = (m.from ?? 'sender@example.com').split('@')
          add(
            ` ENVELOPE (NIL ${quoted(m.subject ?? `Subject ${m.uid}`)} ((${quoted(m.fromName ?? 'Sender')} NIL "${user}" "${host}")) NIL NIL (("Me" NIL "me" "example.com")) NIL NIL NIL "<${m.uid}@example.com>")`,
          )
        }
        if (/BODYSTRUCTURE/.test(rest)) add(` BODYSTRUCTURE ${structure(root)}`)
        for (const q of rest.matchAll(/BODY\.PEEK\[([\d.]*\d|TEXT|HEADER)(\.MIME)?\](?:<(\d+)\.(\d+)>)?/g)) {
          const p = partAt(root, q[1]!)
          if (!p) continue
          let body = q[2] || q[1] === 'HEADER' ? Buffer.from(mime(p)) : encoded(p.body)
          if (q[3]) body = body.subarray(Number(q[3]), Number(q[3]) + Number(q[4]))
          add(` BODY[${q[1]}${q[2] ?? ''}]${q[3] ? `<${q[3]}>` : ''} {${body.length}}\r\n`)
          add(body)
        }
        add(')\r\n')
        write(Buffer.concat(out))
      })
      ok()
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as AddressInfo
  const endpoint: MailEndpoint = { host: '127.0.0.1', port, servername: 'localhost', ca: cert.cert }
  const notify = (line: string) => {
    for (const s of sockets) {
      const tell = listeners.get(s)!
      if (idling.has(tell)) tell(line)
      else waiting.set(s, `${waiting.get(s) ?? ''}${line}\r\n`)
    }
  }
  return {
    endpoint,
    options,
    box,
    /** Commands as received. A sign-in is recorded without its arguments. */
    commands,
    violations,
    logins: () => logins,
    connections: () => sockets.size,
    idling: () => idling.size,
    add(m: FakeMessage) {
      box.messages.push(m)
      notify(`* ${box.messages.length} EXISTS`)
    },
    remove(uid: number) {
      const i = box.messages.findIndex((m) => m.uid === uid)
      box.messages.splice(i, 1)
      notify(`* ${i + 1} EXPUNGE`)
    },
    drop: () => sockets.forEach((s) => s.destroy()),
    async stop() {
      sockets.forEach((s) => s.destroy())
      await new Promise((r) => server.close(r))
    },
  }
}

const textOf = (p: FakePart | undefined): string =>
  !p
    ? ''
    : 'multipart' in p
      ? p.children.map(textOf).join(' ')
      : p.type.startsWith('text/')
        ? p.body.toString('utf8')
        : ''

function internalDate(d: Date) {
  const month = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })
  return `${String(d.getUTCDate()).padStart(2, '0')}-${month}-${d.getUTCFullYear()} ${d.toISOString().slice(11, 19)} +0000`
}
