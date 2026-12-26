// Running servers to show on the new tab screen. Picks only ports that serve web pages (same as orca's new tab screen).
import type { BrowserServer } from '@pitter/protocol'

const LIMIT_MS = 1500
/** The title is near the start. Do not read an endless response to the end. */
const READ_MAX = 64 * 1024

/** https servers with self-signed certificates cannot be verified and are not shown. */
export async function probeServers(ports: number[]): Promise<BrowserServer[]> {
  const all = await Promise.all([...new Set(ports)].map(probe))
  return all.filter((s) => s !== undefined)
}

async function probe(port: number): Promise<BrowserServer | undefined> {
  const signal = AbortSignal.timeout(LIMIT_MS)
  const ask = (host: string) =>
    fetch(`http://${host}:${port}/`, { signal, headers: { accept: 'text/html' } }).catch(() => undefined)
  // Some dev servers, such as Vite, listen only on IPv6.
  const r = (await ask('127.0.0.1')) ?? (signal.aborted ? undefined : await ask('[::1]'))
  if (!r) return undefined
  if (!r.headers.get('content-type')?.includes('text/html')) {
    await r.body?.cancel().catch(() => {})
    return undefined
  }
  return { port, url: `http://localhost:${port}/`, title: await titleOf(r) }
}

async function titleOf(r: Response): Promise<string> {
  const reader = r.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let text = ''
  try {
    while (text.length < READ_MAX) {
      const { done, value } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
      if (/<\/title>/i.test(text)) break
    }
  } catch {
    // Even if it was cut off late, it is known to be a web page.
  }
  await reader.cancel().catch(() => {})
  const raw = /<title[^>]*>([^<]*)<\/title>/i.exec(text)?.[1] ?? ''
  const NAMES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }
  return raw
    .replace(/&(amp|lt|gt|quot|#39);/g, (_m, n: string) => NAMES[n]!)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)
}
