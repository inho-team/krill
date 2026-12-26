import { randomBytes } from 'node:crypto'
import type { DocChunk, DocRefusal } from '@pitter/orca-client'
import { DOC_SCHEME, FilePath, type BrowserDocOpen, type DocProblem } from '@pitter/protocol'
import { byteRange, mediaType } from '../shared/media.js'

// Preview of worktree files. The rules follow orca's (MIT) document-preview (source: packages/orca-client/NOTICE.md).
// Scripts in the document run too, but they can read only the document's folder and send nothing outside.

export type DocRead = (
  doc: BrowserDocOpen,
  a: { path: string; entry: string; roots: string[]; offset: number; length: number },
  signal: AbortSignal,
) => Promise<DocChunk | DocRefusal>
type Grant = { doc: BrowserDocOpen; roots: string[]; told: (p: DocProblem) => void }

/** Bytes read at a time. */
const CHUNK = 384 * 1024
const POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self'",
  "form-action 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join('; ')
const TEXT: Record<string, string> = {
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  json: 'application/json',
  txt: 'text/plain',
  md: 'text/plain',
  csv: 'text/plain',
  xml: 'text/xml',
}
const FONTS: Record<string, string> = { woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf' }
export function docType(path: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''
  return TEXT[ext] ? `${TEXT[ext]}; charset=utf-8` : (FONTS[ext] ?? mediaType(path))
}

/** Splits a preview address into name and path. undefined if it is not a preview address. */
export function readDocUrl(raw: string): { grant: string; path: string } | undefined {
  const url = URL.parse(raw)
  if (url?.protocol !== `${DOC_SCHEME}:` || !/^[0-9a-f]{32}$/.test(url.hostname)) return undefined
  try {
    const path = url.pathname.split('/').filter(Boolean).map(decodeURIComponent).join('/')
    return { grant: url.hostname, path }
  } catch {
    return undefined
  }
}
export const docUrl = (grant: string, path: string) =>
  `${DOC_SCHEME}://${grant}/${path.split('/').map(encodeURIComponent).join('/')}`
const folderOf = (path: string) => path.split('/').slice(0, -1).join('/')

export class BrowserDocs {
  private readonly grants = new Map<string, Grant>()
  constructor(private readonly read: DocRead) {}

  /** Makes a name under which one document can be seen. told receives the files that could not be read. */
  open(doc: BrowserDocOpen, told: Grant['told']): string {
    const id = randomBytes(16).toString('hex')
    this.grants.set(id, { doc, roots: [], told })
    return docUrl(id, doc.path)
  }

  close(url: string): void {
    const at = readDocUrl(url)
    if (at) this.grants.delete(at.grant)
  }

  /** Lets this file's folder be read. */
  allow(url: string, path: string): void {
    const grant = this.grants.get(readDocUrl(url)?.grant ?? '')
    if (grant && !grant.roots.includes(folderOf(path))) grant.roots.push(folderOf(path))
  }

  async respond(req: { url: string; range?: string | undefined; signal: AbortSignal }): Promise<Response> {
    const at = readDocUrl(req.url)
    const grant = at && this.grants.get(at.grant)
    if (!grant) return refuse(404)
    const path = at.path || grant.doc.path
    // The icon that browsers look for on their own is usually missing.
    const told = (why: DocProblem['why']) => {
      if (path !== 'favicon.ico' && !req.signal.aborted) grant.told({ why, path })
      return refuse(why === 'denied' ? 403 : why === 'too_large' ? 413 : 404)
    }
    if (!FilePath.safeParse(path).success) return refuse(404)
    const want = byteRange(req.range)
    if (want === 'bad') return refuse(416)
    const read = (offset: number, length: number) =>
      this.read(
        grant.doc,
        { path, entry: grant.doc.path, roots: grant.roots, offset, length: Math.max(1, Math.min(length, CHUNK)) },
        req.signal,
      )
    try {
      const head = await headOf(want, read)
      if (typeof head === 'string') return told(head)
      const { first, start } = head
      const { size, version } = first
      const end = Math.min(want?.end ?? size - 1, size - 1)
      const headers = headersOf(path)
      if (want && (start >= size || end < start))
        return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } })
      const body = streamOf({ first: first.bytes, start, end, version }, read, (why) => grant.told({ why, path }))
      return new Response(size === 0 ? null : body, {
        status: want ? 206 : 200,
        headers: {
          ...headers,
          'content-length': String(size === 0 ? 0 : end - start + 1),
          ...(want ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
        },
      })
    } catch (e) {
      if (!req.signal.aborted) console.error('[pitter] could not read a preview file', (e as Error).name)
      return told('unreachable')
    }
  }
}

type Read = (offset: number, length: number) => ReturnType<DocRead>

const headersOf = (path: string) => ({
  'content-type': docType(path),
  'accept-ranges': 'bytes',
  'cache-control': 'no-store',
  'content-security-policy': POLICY,
  'x-content-type-options': 'nosniff',
  // Keep text from leaking out through name lookups.
  'x-dns-prefetch-control': 'off',
  'referrer-policy': 'no-referrer',
})

/** The first part. If a range from the end is asked for, learn the size first. */
async function headOf(want: Exclude<ReturnType<typeof byteRange>, 'bad'>, read: Read) {
  if (want?.last === undefined) {
    const start = want?.start ?? 0
    const first = await read(start, CHUNK)
    return typeof first === 'string' ? first : { first, start }
  }
  const peek = await read(0, 1)
  if (typeof peek === 'string') return peek
  const { size, version } = peek
  const start = Math.max(0, size - want.last)
  const first = size > 0 ? await read(start, size - start) : peek
  return typeof first === 'string' ? first : { first: { ...first, size, version }, start }
}

/** Reads the rest as needed and joins it. */
function streamOf(
  { first, start, end, version }: { first: Uint8Array; start: number; end: number; version: string },
  read: Read,
  told: (why: DocProblem['why']) => void,
): ReadableStream<Uint8Array> {
  let next: Uint8Array | undefined = first
  let from = start
  const more = async () => {
    const got = await read(from, end - from + 1)
    // Do not join text of a different version from the first part.
    if (typeof got !== 'string' && got.version === version) return got.bytes
    told(typeof got === 'string' ? got : 'changed')
    return undefined
  }
  return new ReadableStream<Uint8Array>({
    pull: async (out) => {
      try {
        const got = next ?? (await more())
        next = undefined
        if (!got?.length) return out.error(new Error('The file changed while being read.'))
        const part = got.subarray(0, end - from + 1)
        out.enqueue(new Uint8Array(part))
        from += part.length
        if (from > end) out.close()
      } catch (e) {
        out.error(e)
      }
    },
  })
}

const refuse = (status: number) => new Response('', { status, headers: { 'content-security-policy': POLICY } })
