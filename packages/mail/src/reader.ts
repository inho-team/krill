import type { Readable } from 'node:stream'
import type { MailAttachment, MailPerson, MailProvider } from '@pitter/protocol'
import { ImapFlow, type FetchMessageObject, type MessageAddressObject } from 'imapflow'
import { MailError, toMailError } from './errors.js'
import { layoutOf } from './structure.js'

/** Where a service answers. Tests add their own certificate authority; checking is never turned off. */
export type MailEndpoint = { host: string; port: number; servername?: string; ca?: string }

export const ENDPOINTS: Record<MailProvider, MailEndpoint> = {
  gmail: { host: 'imap.gmail.com', port: 993 },
  naver: { host: 'imap.naver.com', port: 993 },
}

export type MessageRow = {
  uid: number
  from: MailPerson
  subject: string
  at: number
  unread: boolean
  attachments: boolean
}
export type MailText = { html: boolean; text: string }
export type OpenedMessage = {
  row: MessageRow
  to: MailPerson[]
  texts: MailText[]
  /** Images inside the message, by content id, as data: addresses. */
  images: Record<string, string>
  attachments: MailAttachment[]
  truncated: boolean
}
export type SearchHits = { rows: MessageRow[]; more: boolean }

/**
 * Reads one inbox. These functions are the whole surface: nothing here can change the mailbox,
 * and the IMAP connection itself is not handed out.
 */
export interface MailReader {
  /** Changes when the service renumbers the inbox. Cached rows are then worthless. */
  readonly validity: string
  /** Messages received since the day of `since`, and which of them are unread. */
  list(since: Date): Promise<{ uids: number[]; unread: Set<number> }>
  rows(uids: number[]): Promise<MessageRow[]>
  /** Undefined when the message is gone. */
  open(uid: number): Promise<OpenedMessage | undefined>
  attachment(uid: number, part: string): Promise<{ file: MailAttachment; content: Readable } | undefined>
  /** Searches the whole inbox on the service, newest first. */
  search(text: string, limit: number): Promise<SearchHits>
  /** Called when the service says that the inbox changed. */
  watch(onChange: () => void): void
  /** Called once when the connection ends without close(). */
  onLost(cb: () => void): void
  close(): void
}

const CONNECT_MS = 15_000
const TEXT_BYTES = 2_000_000
const IMAGE_BYTES = 10_000_000
const SAFE_IMAGE = /^image\/(png|jpe?g|gif|webp)$/

const person = (a: MessageAddressObject | undefined): MailPerson => ({ name: a?.name ?? '', address: a?.address ?? '' })

function rowOf(m: FetchMessageObject): MessageRow {
  const at = new Date(m.internalDate ?? m.envelope?.date ?? 0).getTime()
  return {
    uid: m.uid,
    from: person(m.envelope?.from?.[0]),
    subject: m.envelope?.subject ?? '',
    at: Number.isFinite(at) ? at : 0,
    unread: !m.flags?.has('\\Seen'),
    attachments: layoutOf(m.bodyStructure).attachments.length > 0,
  }
}

async function bytes(content: Readable): Promise<Buffer> {
  const parts: Buffer[] = []
  for await (const b of content) parts.push(b as Buffer)
  return Buffer.concat(parts)
}

const ROW = { uid: true, flags: true, envelope: true, bodyStructure: true, internalDate: true } as const
const byUid = { uid: true } as const

class ImapReader implements MailReader {
  private closed = false

  constructor(private readonly imap: ImapFlow) {}

  get validity(): string {
    return this.imap.mailbox ? String(this.imap.mailbox.uidValidity) : ''
  }

  async list(since: Date) {
    return this.run('SEARCH', async () => {
      const uids = this.found(await this.imap.search({ since }, byUid))
      const unread = this.found(await this.imap.search({ since, seen: false }, byUid))
      return { uids, unread: new Set(unread) }
    })
  }

  async rows(uids: number[]) {
    if (!uids.length) return []
    return this.run('FETCH', async () => {
      const found = await this.imap.fetchAll(uids, ROW, byUid)
      // Unsolicited flag updates of other messages can be mixed in without the requested fields.
      return found.filter((m) => m.envelope && uids.includes(m.uid)).map(rowOf)
    })
  }

  async open(uid: number) {
    return this.run('FETCH', async () => {
      const m = await this.imap.fetchOne(String(uid), ROW, byUid)
      if (!m || !m.envelope) return undefined
      const layout = layoutOf(m.bodyStructure)
      const texts: MailText[] = []
      let left = TEXT_BYTES
      let truncated = false
      for (const t of layout.texts) {
        if (left <= 0) {
          truncated = true
          break
        }
        // One byte over the limit tells a long text from one that just fits.
        const { content } = await this.imap.download(String(uid), t.part, { uid: true, maxBytes: left + 1 })
        if (!content) return undefined
        let body = await bytes(content)
        if (body.length > left) {
          truncated = true
          body = body.subarray(0, left)
        }
        left -= body.length
        texts.push({ html: t.html, text: new TextDecoder().decode(body) })
      }
      const source = texts.map((t) => (t.html ? t.text : '')).join('\n')
      const images: Record<string, string> = Object.create(null) as Record<string, string>
      let room = IMAGE_BYTES
      for (const i of layout.images) {
        if (!SAFE_IMAGE.test(i.type) || i.size > room || !source.includes(i.id)) continue
        const { content } = await this.imap.download(String(uid), i.part, { uid: true, maxBytes: room + 1 })
        if (!content) continue
        const body = await bytes(content)
        if (body.length > room) continue
        room -= body.length
        images[i.id] = `data:${i.type};base64,${body.toString('base64')}`
      }
      // Images that the text does not show would otherwise vanish.
      const unshown = layout.images
        .filter((i) => !(i.id in images))
        .map(({ part, type, size }) => ({ part, type, size, name: '' }))
      return {
        row: rowOf(m),
        to: (m.envelope.to ?? []).map(person),
        texts,
        images,
        attachments: [...layout.attachments, ...unshown],
        truncated,
      }
    })
  }

  async attachment(uid: number, part: string) {
    return this.run('FETCH', async () => {
      const m = await this.imap.fetchOne(String(uid), { uid: true, bodyStructure: true }, byUid)
      if (!m) return undefined
      const { attachments, images } = layoutOf(m.bodyStructure)
      const file = [...attachments, ...images.map((i) => ({ ...i, name: '' }))].find((a) => a.part === part)
      if (!file) return undefined
      const { content } = await this.imap.download(String(uid), part, { uid: true, decodeText: false })
      return content && { file: { part, name: file.name, type: file.type, size: file.size }, content }
    })
  }

  async search(text: string, limit: number) {
    const uids = await this.run('SEARCH', async () => this.found(await this.imap.search({ text }, byUid)))
    const newest = uids.sort((a, b) => b - a).slice(0, limit)
    return { rows: await this.rows(newest), more: uids.length > limit }
  }

  watch(onChange: () => void) {
    this.imap.on('exists', onChange)
    this.imap.on('expunge', onChange)
    this.imap.on('flags', onChange)
  }

  onLost(cb: () => void) {
    this.imap.once('close', () => {
      if (!this.closed) cb()
    })
  }

  close() {
    this.closed = true
    this.imap.close()
  }

  /** The library answers false when the command could not be carried out. */
  private found(uids: number[] | false | undefined): number[] {
    if (!uids) throw new MailError(this.imap.usable ? 'protocol' : 'lost', 'SEARCH')
    return uids
  }

  private async run<T>(command: string, fn: () => Promise<T>): Promise<T> {
    if (this.closed || !this.imap.usable) throw new MailError('lost', command)
    try {
      return await fn()
    } catch (e) {
      // A dropped connection can surface as any error of the running command.
      if (!(e instanceof MailError) && !this.imap.usable) throw new MailError('lost', command)
      throw toMailError(e, command)
    }
  }
}

/** Connects, signs in and opens the inbox read-only. */
export async function openReader(
  endpoint: MailEndpoint,
  auth: { address: string; password: string },
  signal?: AbortSignal,
): Promise<MailReader> {
  const { host, port, servername = host, ca } = endpoint
  const imap = new ImapFlow({
    host,
    port,
    secure: true,
    servername,
    tls: { servername, ...(ca ? { ca } : {}) },
    auth: { user: auth.address, pass: auth.password },
    // The library logs addresses and subjects.
    logger: false,
    // Without this the service is told the operating system and its version.
    clientInfo: { name: 'Pitter', version: '1', vendor: 'Pitter', 'support-url': '', os: '' },
    connectionTimeout: CONNECT_MS,
    greetingTimeout: CONNECT_MS,
  })
  // Errors also reach the running command. Without a listener they would end the process.
  imap.on('error', () => {})
  const abort = () => imap.close()
  signal?.addEventListener('abort', abort, { once: true })
  let step = 'LOGIN'
  try {
    signal?.throwIfAborted()
    await imap.connect()
    step = 'EXAMINE'
    const box = await imap.mailboxOpen('INBOX', { readOnly: true })
    if (!box.readOnly) throw new MailError('protocol', step)
    signal?.throwIfAborted()
    return new ImapReader(imap)
  } catch (e) {
    imap.close()
    throw signal?.aborted ? new MailError('lost', step) : toMailError(e, step)
  } finally {
    signal?.removeEventListener('abort', abort)
  }
}
