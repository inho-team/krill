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

/** Cleans the text of each page and joins the pages with page marks. Empty if there are no characters. */
export function pdfText(raw: string[]): string {
  const pages = raw.map((page) =>
    page
      .replace(/\r\n?/g, '\n')
      // The hyphen of an English word split at the end of a line.
      .replace(/\uFFFE\n?/g, '')
      // Some PDFs output spaces as control characters.
      // oxlint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' '),
  )
  const all = pages.join('\n')
  if (!/\S/.test(all)) return ''
  // In a document that leaves a space at line ends, a line end without a space is the middle of a word.
  const keepsSpace = /[가-힣] +\n/.test(all)
  return pages
    .map((page, i) => mark('page', i + 1) + plainOfMarks(keepsSpace ? joinWords(page) : page).trim())
    .join('\n\n')
}

/** Joins lines broken in the middle of a Korean word. Short lines such as titles and tables do not continue on the next line, so they are left as they are. */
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
