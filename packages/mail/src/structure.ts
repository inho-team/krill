import type { MailAttachment } from '@pitter/protocol'
import type { MessageStructureObject } from 'imapflow'

export type TextPart = { part: string; html: boolean }
export type InlineImage = { part: string; id: string; type: string; size: number }
export type Layout = { texts: TextPart[]; images: InlineImage[]; attachments: MailAttachment[] }

type Node = MessageStructureObject

const isText = (n: Node) => /^text\/(html|plain)$/i.test(n.type ?? '') && !attached(n)
const fileName = (n: Node) => n.dispositionParameters?.filename ?? n.parameters?.name
const attached = (n: Node) => n.disposition?.toLowerCase() === 'attachment' || (!!fileName(n) && !n.id)
/** Base64 is a third larger than the file. */
const decodedSize = (n: Node) => {
  const size = n.size ?? 0
  return n.encoding?.toLowerCase() === 'base64' ? Math.floor((size / 78) * 57) : size
}

/** The texts to show, in reading order. Of the alternatives, HTML wins over plain text. */
function textsOf(n: Node): TextPart[] {
  const children = n.childNodes
  if (!children || !/^multipart\//i.test(n.type ?? ''))
    return isText(n) ? [{ part: n.part ?? '1', html: /html/i.test(n.type) }] : []
  if (!/^multipart\/alternative$/i.test(n.type)) return children.flatMap(textsOf)
  const options = children.map(textsOf).filter((t) => t.length)
  return options.findLast((t) => t.some((x) => x.html)) ?? options.at(-1) ?? []
}

/** Leaves that are not part of a text. A forwarded message counts as one attachment. */
function leaves(n: Node): Node[] {
  return n.childNodes && /^multipart\//i.test(n.type ?? '') ? n.childNodes.flatMap(leaves) : [n]
}

export function layoutOf(root: Node | undefined): Layout {
  if (!root) return { texts: [], images: [], attachments: [] }
  const images: InlineImage[] = []
  const attachments: MailAttachment[] = []
  for (const n of leaves(root)) {
    if (isText(n)) continue
    const part = n.part ?? '1'
    const type = (n.type ?? 'application/octet-stream').toLowerCase()
    const inline = !!n.id && type.startsWith('image/') && n.disposition?.toLowerCase() !== 'attachment'
    if (inline) images.push({ part, id: n.id!.replace(/^<|>$/g, ''), type, size: decodedSize(n) })
    else attachments.push({ part, name: fileName(n) ?? '', type, size: decodedSize(n) })
  }
  return { texts: textsOf(root), images, attachments }
}
