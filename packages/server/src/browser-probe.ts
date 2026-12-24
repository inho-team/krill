// 새 탭 화면에 보일 실행 중인 서버. 웹 페이지를 주는 포트만 고른다(orca의 새 탭 화면과 같다).
import type { BrowserServer } from '@pitter/protocol'

const LIMIT_MS = 1500
/** 제목은 앞부분에 있다. 끝나지 않는 응답을 끝까지 받지 않는다. */
const READ_MAX = 64 * 1024

/** 자체 서명한 https 서버는 확인할 수 없어 나오지 않는다. */
export async function probeServers(ports: number[]): Promise<BrowserServer[]> {
  const all = await Promise.all([...new Set(ports)].map(probe))
  return all.filter((s) => s !== undefined)
}

async function probe(port: number): Promise<BrowserServer | undefined> {
  const signal = AbortSignal.timeout(LIMIT_MS)
  const ask = (host: string) =>
    fetch(`http://${host}:${port}/`, { signal, headers: { accept: 'text/html' } }).catch(() => undefined)
  // Vite처럼 IPv6에서만 듣는 개발 서버도 있다.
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
    // 늦게 끊겨도 웹 페이지인 것은 알았다.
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
