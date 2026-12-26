import sanitize from 'sanitize-html'

// Mail HTML is untrusted. This is the first layer; the frame without scripts and its CSP are the others.

export type CleanInput = {
  texts: { html: boolean; text: string }[]
  /** Images inside the message, by content id, as data: addresses. */
  images: Record<string, string>
  /** The user asked to see the remote images of this message. */
  remoteImages: boolean
}
export type CleanResult = { html: string; blockedImages: number }

/** The app catches this scheme, shows the real address and asks before opening it. */
const LINK = 'pitter-mail:'

const TAGS =
  'a abbr address article aside b bdi bdo big blockquote br caption center cite code col colgroup dd del details dfn div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark ol p pre q s samp section small span strike strong sub summary sup table tbody td tfoot th thead time tr tt u ul var wbr'.split(
    ' ',
  )
const LAYOUT = ['style', 'align', 'valign', 'bgcolor', 'width', 'height', 'colspan', 'rowspan', 'dir', 'lang', 'title']

const STYLES =
  'background-color color font-family font-size font-style font-weight line-height letter-spacing text-align text-decoration text-indent text-transform vertical-align white-space word-break direction display width max-width min-width height max-height min-height border-collapse border-spacing table-layout list-style-type opacity'.split(
    ' ',
  )
const SIDES = ['', '-top', '-right', '-bottom', '-left']
/** No parentheses except colours, so no url(), and no backslash that could hide one. */
const VALUE = /^(?:[\w\s#.,%'"!/+-]|(?:rgb|hsl)a?\([\d\s.,%/]+\))+$/i
const allowedStyles = {
  '*': Object.fromEntries(
    [
      ...STYLES,
      'border-radius',
      ...SIDES.flatMap((s) => [`margin${s}`, `padding${s}`, `border${s}`]),
      ...['color', 'width', 'style'].flatMap((k) => SIDES.map((s) => `border${s}-${k}`)),
    ].map((name) => [name, [VALUE]]),
  ),
}

const escape = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

function link(href: string | undefined): string | undefined {
  const raw = href?.trim() ?? ''
  if (!/^(https?|mailto):/i.test(raw) || !URL.canParse(raw)) return undefined
  try {
    return LINK + encodeURIComponent(new URL(raw).href)
  } catch {
    // A lone surrogate cannot be encoded.
    return undefined
  }
}

const anchor = (href: string | undefined): sanitize.Attributes => {
  const to = link(href)
  return to ? { href: to, target: '_blank', rel: 'noopener noreferrer' } : {}
}

function plain(text: string): string {
  const out: string[] = []
  let at = 0
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]']/g)) {
    const to = link(m[0])
    if (!to) continue
    out.push(escape(text.slice(at, m.index)))
    out.push(`<a href="${escape(to)}" target="_blank" rel="noopener noreferrer">${escape(m[0])}</a>`)
    at = m.index + m[0].length
  }
  out.push(escape(text.slice(at)))
  return `<div style="white-space:pre-wrap">${out.join('')}</div>`
}

export function cleanMail({ texts, images, remoteImages }: CleanInput): CleanResult {
  let blockedImages = 0
  const image = ({ src, ...rest }: sanitize.Attributes): sanitize.Attributes => {
    const raw = src?.trim() ?? ''
    if (/^cid:/i.test(raw)) {
      let id = raw.slice(4)
      try {
        id = decodeURIComponent(id)
      } catch {
        // Not encoded. Look it up as written.
      }
      const found = Object.hasOwn(images, id) ? images[id] : undefined
      return found ? { ...rest, src: found } : rest
    }
    if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(raw)) return { ...rest, src: raw }
    if (!/^(https?:)?\/\//i.test(raw)) return rest
    // http and protocol-relative images are only ever asked for over https.
    const url = raw.replace(/^(https?:)?\/\//i, 'https://')
    if (remoteImages && URL.canParse(url)) return { ...rest, src: url }
    blockedImages++
    return rest
  }
  const options: sanitize.IOptions = {
    allowedTags: TAGS,
    allowedAttributes: {
      '*': LAYOUT,
      a: ['href', 'target', 'rel'],
      img: ['src', 'alt', 'width', 'height'],
      font: ['color', 'face', 'size'],
      table: ['border', 'cellpadding', 'cellspacing'],
      ol: ['start', 'type'],
      details: ['open'],
    },
    allowedSchemes: ['pitter-mail'],
    allowedSchemesByTag: { img: ['data', 'https'] },
    allowProtocolRelative: false,
    allowedStyles,
    nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'title', 'template', 'svg', 'math'],
    transformTags: {
      a: (tagName, { href, target: _t, rel: _r, ...rest }) => ({ tagName, attribs: { ...rest, ...anchor(href) } }),
      img: (tagName, attribs) => ({ tagName, attribs: image(attribs) }),
    },
  }
  const html = texts.map((t) => (t.html ? sanitize(t.text, options) : plain(t.text))).join('<hr>')
  return { html, blockedImages }
}
