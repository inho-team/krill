import type { Nodes, Root } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { cjkFriendlyExtension } from 'micromark-extension-cjk-friendly'
import { gfm } from 'micromark-extension-gfm'

/** 답의 마크다운. 한글이 바로 붙은 굵은 글도 읽는다(웹과 같은 확장). */
export const parseMarkdown = (text: string): Root =>
  fromMarkdown(text, { extensions: [gfm(), cjkFriendlyExtension()], mdastExtensions: [gfmFromMarkdown()] })

/** 답 안의 링크 가운데 폰에서 열어도 되는 것. 파일 경로나 앱 주소는 열지 않는다. */
export const canOpen = (url: string) => /^(https?|mailto):/i.test(url)

const INLINE = new Set(['paragraph', 'heading', 'tableCell', 'strong', 'emphasis', 'delete', 'link', 'linkReference'])

const plain = (node: Nodes): string => {
  if (node.type === 'break') return '\n'
  if (node.type === 'image') return node.alt ?? ''
  if (node.type === 'html') return ''
  if ('value' in node) return node.value
  if (!('children' in node)) return ''
  const parts = node.children.map(plain)
  if (INLINE.has(node.type)) return parts.join('')
  return parts.filter(Boolean).join(node.type === 'tableRow' ? ' ' : '\n')
}

/** Text without Markdown marks, for list previews. Falls back to the source when nothing is left. */
export const plainText = (text: string): string => plain(parseMarkdown(text)) || text
