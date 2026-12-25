// 원격 모드(Windows): 서버를 품지 않고 맥북 Pitter의 외부 주소에 붙는다.
import { readFileSync, writeFileSync } from 'node:fs'

/** Windows 토스트는 시작 메뉴 바로가기의 AUMID와 같아야 뜬다(electron-builder appId). */
export const WINDOWS_APP_ID = 'dev.pitter.desktop'

export function isRemoteMode(platform: string, env: Record<string, string | undefined>): boolean {
  return platform === 'win32' || env.PITTER_REMOTE === '1'
}

/** 사용자가 적은 Pitter 주소를 출처(origin)로 바꾼다. https만, 시험용 localhost만 http. */
export function normalizeServerUrl(input: string): { url: string; pairCode?: string } | { error: string } {
  const raw = input.trim()
  if (!raw) return { error: 'empty' }
  let u: URL
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    return { error: 'invalid' }
  }
  const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost'
  if (u.protocol === 'https:' || (u.protocol === 'http:' && local)) {
    if (!u.hostname || /\s/.test(raw)) return { error: 'invalid' }
    // 등록 링크(/pair?code=…)를 붙여 넣었으면 코드를 남겨 등록 화면에 채운다.
    const code = u.pathname === '/pair' ? u.searchParams.get('code') : null
    return code && /^[A-HJ-NP-Z2-9]{8}$/.test(code) ? { url: u.origin, pairCode: code } : { url: u.origin }
  }
  return { error: 'https' }
}

export function loadRemote(file: string): string | undefined {
  try {
    const v = (JSON.parse(readFileSync(file, 'utf8')) as { url?: unknown }).url
    if (typeof v !== 'string') return undefined
    const n = normalizeServerUrl(v)
    return 'url' in n ? n.url : undefined
  } catch {
    return undefined
  }
}

export function saveRemote(file: string, url: string | undefined): void {
  writeFileSync(file, JSON.stringify(url ? { url } : {}))
}

/** 주소의 출처가 정확히 같은가(앞부분 일치로 비교하면 mac.ts.net.evil.com도 통과한다). */
export function sameOrigin(url: string | undefined, origin: string): boolean {
  if (!url) return false
  try {
    return new URL(url).origin === new URL(origin).origin
  } catch {
    return false
  }
}

/** 주소가 앱에 든 그 파일(쿼리 무시)인가. */
export function isFileOf(url: string | undefined, page: string): boolean {
  if (!url) return false
  try {
    const a = new URL(url)
    const b = new URL(page)
    return a.protocol === 'file:' && b.protocol === 'file:' && a.pathname === b.pathname
  } catch {
    return false
  }
}
