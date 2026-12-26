/**
 * No scripts, and an origin of its own. allow-popups only lets a pressed link reach the app, which opens nothing and
 * shows the address instead. Never add allow-scripts or allow-same-origin: the content comes from strangers.
 */
export const MAIL_SANDBOX = 'allow-popups'

/** The page of one message. Mail is written for white paper, so it does not follow the skin. */
export function mailDocument(html: string, images: boolean): string {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; img-src data:${images ? ' https:' : ''}`
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer"><meta name="color-scheme" content="light"><style>
body{margin:0;padding:16px 20px;background:#fff;color:#1d1c1d;font:14px/1.55 system-ui,sans-serif;overflow-wrap:anywhere}
img{max-width:100%;height:auto}
a{color:#1264a3}
</style></head><body>${html}</body></html>`
}
