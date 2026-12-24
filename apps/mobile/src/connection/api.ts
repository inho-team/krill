import { API_VERSION, type ApiError, type AppPaired, type TreeRepo, type WhoAmI } from '@pitter/protocol'
import type { PairTarget } from './pair-link'

export type Credentials = { origin: string; token: string; deviceName: string }

/**
 * 요청이 실패한 이유. revoked일 때만 저장한 토큰을 지운다.
 * outdated_*는 앱과 서버의 API 버전이 맞지 않는 것이다.
 */
export type Failure = 'unreachable' | 'revoked' | 'cloudflare' | 'outdated_server' | 'outdated_app' | 'refused'

export class RequestFailed extends Error {
  constructor(
    readonly reason: Failure,
    /** 서버가 준 설명. 토큰과 코드는 들어 있지 않다. */
    readonly detail?: string,
  ) {
    super(detail ?? reason)
  }
}

const TIMEOUT_MS = 10_000

export type Fetch = typeof fetch

async function call(
  doFetch: Fetch,
  origin: string,
  path: string,
  init: { method?: string; token?: string; body?: unknown } = {},
): Promise<unknown> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS)
  try {
    const r = await doFetch(`${origin}${path}`, {
      method: init.method ?? 'GET',
      // 앱은 쿠키를 보내지도 저장하지도 않는다.
      credentials: 'omit',
      signal: abort.signal,
      headers: {
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })
    // Access 로그인 화면으로 넘어갔다. 앱은 아직 이 로그인을 하지 않는다.
    if (/^https:\/\/[^/]+\.cloudflareaccess\.com\//.test(r.url)) throw new RequestFailed('cloudflare')
    const body: unknown = await r.json().catch(() => undefined)
    if (r.ok && body !== undefined) return body
    const error = body as Partial<ApiError> | undefined
    // 다른 서버나 중간 장비가 준 401에는 토큰을 지우지 않는다.
    if (r.status === 401 && error?.code === 'unauthorized') throw new RequestFailed('revoked')
    if (r.status === 403 && error?.code === 'forbidden') throw new RequestFailed('cloudflare', error.message)
    if (typeof error?.code === 'string') throw new RequestFailed('refused', error.message)
    throw new RequestFailed('unreachable')
  } catch (e) {
    throw e instanceof RequestFailed ? e : new RequestFailed('unreachable')
  } finally {
    clearTimeout(timer)
  }
}

function checkVersion(who: WhoAmI): void {
  if (who.kind !== 'device') throw new RequestFailed('unreachable')
  if ((who.appApi ?? 0) < API_VERSION) throw new RequestFailed('outdated_server')
  if (who.appApi! > API_VERSION) throw new RequestFailed('outdated_app')
}

/** 일회용 코드로 이 폰을 등록한다. */
export async function claim(doFetch: Fetch, target: PairTarget, name: string): Promise<Credentials> {
  const paired = (await call(doFetch, target.origin, '/api/v1/pair', {
    method: 'POST',
    body: { code: target.code, name, client: 'app' },
  })) as AppPaired
  // 옛 서버는 client를 모르고 쿠키만 준다. 토큰이 없으면 앱에서 쓸 수 없다.
  if (typeof paired.token !== 'string') throw new RequestFailed('outdated_server')
  checkVersion(paired)
  return { origin: target.origin, token: paired.token, deviceName: paired.deviceName ?? name }
}

/** 등록이 살아 있고 버전이 맞는지 본다. */
export async function check(doFetch: Fetch, c: Credentials): Promise<void> {
  checkVersion((await call(doFetch, c.origin, '/api/v1/whoami', { token: c.token })) as WhoAmI)
}

export async function tree(doFetch: Fetch, c: Credentials, hostId: string): Promise<TreeRepo[]> {
  const path = `/api/v1/hosts/${encodeURIComponent(hostId)}/tree`
  const list = await call(doFetch, c.origin, path, { token: c.token })
  if (!Array.isArray(list)) throw new RequestFailed('refused')
  return list as TreeRepo[]
}

/** 이 폰의 등록만 해제한다. */
export async function unpair(doFetch: Fetch, c: Credentials): Promise<void> {
  await call(doFetch, c.origin, '/api/v1/pair', { method: 'DELETE', token: c.token })
}
