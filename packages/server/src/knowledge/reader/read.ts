import { csvText } from './csv.js'
import { decode, decodeHtml } from './decode.js'
import { readHtml } from './html.js'
import { readPdf } from './pdf.js'
import { Unreadable, type ReadJob, type ReadResult } from './types.js'

/** Length limit of the extracted text (characters). An expanded CSV can be longer than this. */
const TEXT_MAX = 50_000_000

export async function read(job: ReadJob): Promise<ReadResult> {
  try {
    const { text, title } = await open(job)
    if (!text.trim()) return { ok: false, reason: 'no_text' }
    if (text.length > TEXT_MAX) return { ok: false, reason: 'too_big' }
    return { ok: true, text, ...(title ? { title } : {}) }
  } catch (e) {
    return { ok: false, reason: e instanceof Unreadable ? e.reason : 'broken' }
  }
}

async function open({ kind, bytes, charset, url }: ReadJob): Promise<{ text: string; title?: string }> {
  switch (kind) {
    case 'pdf':
      return { text: await readPdf(bytes) }
    case 'web':
      return readHtml(decodeHtml(bytes, charset), url ?? 'about:blank')
    case 'csv':
      return { text: csvText(decode(bytes, charset)) }
    case 'text':
      return { text: decode(bytes, charset) }
  }
}
