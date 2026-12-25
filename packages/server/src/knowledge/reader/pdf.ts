import { PDFiumLibrary } from '@hyzyla/pdfium/inline'
import { mark, plainOfMarks } from '../marks.js'
import { Unreadable } from './types.js'

export const PDF_PAGES_MAX = 2000

export async function readPdf(bytes: Uint8Array): Promise<string> {
  const library = await PDFiumLibrary.init({ disableBase64Warning: true })
  const document = await library.loadDocument(bytes).catch((e: Error) => {
    throw new Unreadable(/password/i.test(e.message) ? 'locked' : 'broken')
  })
  if (document.getPageCount() > PDF_PAGES_MAX) throw new Unreadable('too_big')
  const pages: string[] = []
  for (const page of document.pages()) {
    pages.push(page.getText())
    page.close()
  }
  document.destroy()
  return pdfText(pages)
}

/** 쪽마다의 글을 다듬어 쪽 표시와 함께 잇는다. 글자가 없으면 빈 글이다. */
export function pdfText(raw: string[]): string {
  const pages = raw.map((page) =>
    page
      .replace(/\r\n?/g, '\n')
      // 줄 끝에서 나뉜 영어 낱말의 붙임표.
      .replace(/\uFFFE\n?/g, '')
      // 빈칸을 제어 문자로 내는 PDF가 있다.
      // oxlint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' '),
  )
  const all = pages.join('\n')
  if (!/\S/.test(all)) return ''
  // 줄 끝에 빈칸을 남기는 문서에서는, 빈칸이 없는 줄 끝은 낱말 가운데다.
  const keepsSpace = /[가-힣] +\n/.test(all)
  return pages
    .map((page, i) => mark('page', i + 1) + plainOfMarks(keepsSpace ? joinWords(page) : page).trim())
    .join('\n\n')
}

/** 한글 낱말 가운데서 바뀐 줄을 붙인다. 제목과 표처럼 짧은 줄은 다음 줄과 이어지지 않으므로 그대로 둔다. */
function joinWords(page: string): string {
  const lines = page.split('\n')
  const lengths = lines.map((line) => line.length).filter(Boolean)
  const typical = lengths.sort((a, b) => a - b)[lengths.length >> 1] ?? 0
  return lines.reduce((text, line, i) => {
    const before = lines[i - 1]!
    const broken = before.length >= typical * 0.6 && /[가-힣]$/.test(before) && /^[가-힣]/.test(line)
    return `${text}${broken ? '' : '\n'}${line}`
  })
}
