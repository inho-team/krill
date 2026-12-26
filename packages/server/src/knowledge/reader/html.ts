import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'
import TurndownService from 'turndown'

/** Turns only the main content into Markdown. Relative addresses are resolved against url. Empty if there is no main content. */
export function readHtml(html: string, url: string): { text: string; title?: string } {
  const { document } = parseHTML(withBody(html))
  // Without removing them, the code of UI parts mixes into the content.
  for (const node of document.querySelectorAll('template,style')) node.remove()
  const base = absolute(document.querySelector('base')?.getAttribute('href') ?? '', url) ?? url
  const article = new Readability(document as unknown as Document, { charThreshold: 200 }).parse()
  const title = article?.title?.trim()
  if (!article?.content) return { text: '', ...(title ? { title } : {}) }
  const { document: body } = parseHTML(`<html><body>${article.content}</body></html>`)
  const text = markdown(base)
    .turndown(body.body as unknown as HTMLElement)
    .trim()
  return { text, ...(title ? { title } : {}) }
}

/** HTML allows leaving out the html, head and body tags, but linkedom does not fill them in. */
function withBody(html: string): string {
  if (/<body[\s>]/i.test(html)) return html
  const title = /<title[^>]*>[^<]*<\/title>/i.exec(html)?.[0] ?? ''
  const rest = html.replace(title, '').replace(/<!doctype[^>]*>|<\/?(?:html|head)(?:\s[^>]*)?>/gi, '')
  return `<html><head>${title}</head><body>${rest}</body></html>`
}

function absolute(href: string, base: string): string | undefined {
  const found = href && URL.canParse(href, base) ? new URL(href, base) : undefined
  return found && /^https?:$/.test(found.protocol) ? found.href : undefined
}

function markdown(base: string): TurndownService {
  const service = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' })
  const flat = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim()
  const link = (text: string, href: string) => `[${text}](<${href.replace(/[<>\\]/g, encodeURIComponent)}>)`
  service.addRule('table', {
    filter: 'table',
    replacement: (_, node) => {
      const rows = [...node.querySelectorAll('tr')].map((row) =>
        [...row.querySelectorAll('th,td')].map((cell) => flat(cell.textContent).replace(/[\\|]/g, '\\$&')),
      )
      const width = Math.max(0, ...rows.map((row) => row.length))
      if (!width) return ''
      const lines = rows.map((row) => `| ${Array.from({ length: width }, (_, i) => row[i] ?? '').join(' | ')} |`)
      lines.splice(1, 0, `|${' --- |'.repeat(width)}`)
      return `\n\n${lines.join('\n')}\n\n`
    },
  })
  service.addRule('code', {
    filter: 'pre',
    replacement: (_, node) => {
      const code = (node.textContent ?? '').replace(/\n$/, '')
      const fence = '`'.repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)))
      return `\n\n${fence}\n${code}\n${fence}\n\n`
    },
  })
  // Images are not loaded. Leave only a link where they were.
  service.addRule('image', {
    filter: 'img',
    replacement: (_, node) => {
      const img = node as HTMLElement
      const src = absolute(img.getAttribute('src') ?? '', base)
      const alt = flat(img.getAttribute('alt')).replace(/[[\]\\]/g, '')
      return src ? link(alt ? `Image: ${alt}` : 'Image', src) : ''
    },
  })
  service.addRule('link', {
    filter: 'a',
    replacement: (content, node) => {
      const text = content.trim()
      const href = absolute((node as HTMLElement).getAttribute('href') ?? '', base)
      // An image inside a link has already become a link. Do not nest them.
      return href && text && !text.includes('](') ? link(text.replace(/\s*\n\s*/g, ' '), href) : content
    },
  })
  return service
}
