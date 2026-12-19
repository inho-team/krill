// 원격 모드(Windows): 서버를 품지 않고 맥북 krill의 외부 주소에 붙는다.
import { readFileSync, writeFileSync } from 'node:fs'

/** Windows 토스트는 시작 메뉴 바로가기의 AUMID와 같아야 뜬다(electron-builder appId). */
export const WINDOWS_APP_ID = 'dev.krill.desktop'

export function isRemoteMode(platform: string, env: Record<string, string | undefined>): boolean {
  return platform === 'win32' || env.KRILL_REMOTE === '1'
}

/** 사용자가 적은 krill 주소를 출처(origin)로 바꾼다. https만, 시험용 localhost만 http. */
export function normalizeServerUrl(input: string): { url: string } | { error: string } {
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
    return { url: u.origin }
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
