/** The server to connect to and the one-time code. */
export type PairTarget = { origin: string; code: string }
export type PairProblem = 'not_pair_link' | 'needs_https' | 'bad_code'

/** Eight uppercase letters and digits without the confusable characters (0·1·O·I). Same as the server's ClaimRequest. */
const CODE = /^[A-HJ-NP-Z2-9]{8}$/

export type ParseOptions = {
  /** http is allowed only in development builds (emulator). */
  allowHttp?: boolean
}

function address(text: string): URL | undefined {
  // URL turns a Hangul address into xn-- and accepts it. Block it: it is an address mistyped on a Korean keyboard, or a lookalike.
  if (/[^\x21-\x7e]/.test(text)) return undefined
  try {
    const url = new URL(text)
    return url.hostname && !url.username && !url.password ? url : undefined
  } catch {
    return undefined
  }
}

function origin(url: URL, opts: ParseOptions): string | PairProblem {
  if (url.protocol === 'https:' || (url.protocol === 'http:' && opts.allowHttp)) return `${url.protocol}//${url.host}`
  return url.protocol === 'http:' ? 'needs_https' : 'not_pair_link'
}

const problem = (v: string): v is PairProblem => !v.includes('://')

/** Reads the QR code the desktop shows (`https://<address>/pair?code=<code>`). */
export function readPairLink(text: string, opts: ParseOptions = {}): PairTarget | PairProblem {
  const url = address(text.trim())
  if (!url || url.pathname !== '/pair') return 'not_pair_link'
  const at = origin(url, opts)
  if (problem(at)) return at
  const code = url.searchParams.get('code') ?? ''
  return CODE.test(code) ? { origin: at, code } : 'bad_code'
}

/** An address and code typed by hand. The address may leave out https://. */
export function readTyped(host: string, code: string, opts: ParseOptions = {}): PairTarget | PairProblem {
  const text = host.trim()
  const url = address(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
  if (!text || !url || !['/', '/pair'].includes(url.pathname)) return 'not_pair_link'
  const at = origin(url, opts)
  if (problem(at)) return at
  const clean = code.replace(/[\s-]/g, '').toUpperCase()
  return CODE.test(clean) ? { origin: at, code: clean } : 'bad_code'
}
