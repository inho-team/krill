import type { Alert, AppPushInput } from '@pitter/protocol'
import { appAlertText } from '@pitter/protocol'
import { createHash, createPrivateKey, sign, type KeyObject } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { connect } from 'node:http2'
import { join } from 'node:path'
import * as z from 'zod'

/** 폰 앱의 식별자. APNs가 어느 앱의 알림인지 이것으로 가른다. */
const TOPIC = 'dev.pitter.mobile'
const APNS = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' } as const
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
/** Apple은 토큰을 20분보다 자주 새로 만들거나 1시간 넘게 쓰면 거절한다. */
const JWT_MS = 40 * 60_000

export type AppSub = AppPushInput & { deviceId: string; createdAt: number }
/** 보낸 결과. gone이면 그 폰이 더는 받지 않으므로 등록을 지운다. */
export type Sent = { kind: 'ok' } | { kind: 'gone' } | { kind: 'failed'; why: string }

type AppleKey = { keyId: string; teamId: string; key: KeyObject }
const ServiceAccount = z.object({
  project_id: z.string().regex(/^[a-z0-9:.-]+$/),
  client_email: z.string().min(1),
  private_key: z.string().min(1),
})
type FirebaseKey = { project: string; email: string; key: KeyObject }

export type Post = (
  url: string,
  headers: Record<string, string>,
  body: string,
  timeoutMs: number,
) => Promise<{ status: number; body: string }>

export type NativePushOptions = {
  /**
   * 사용자가 발급한 키를 두는 폴더.
   * AuthKey_<키 ID>.p8(Apple에서 받은 이름 그대로), apple-team.txt(팀 ID), firebase.json(서비스 계정 키).
   */
  keyDir: string
  /** APNs(HTTP/2). 시험에서 바꾼다. */
  apns?: Post
  fetch?: typeof globalThis.fetch
  now(): number
}

/** 폴더의 키를 읽는다. 없으면 undefined, 있는데 못 쓰면 오류다. 키 내용은 오류에 담지 않는다. */
export function readAppleKey(dir: string): AppleKey | undefined {
  const name = list(dir).find((f) => /^AuthKey_[A-Z0-9]{10}\.p8$/.test(f))
  if (!name) return undefined
  const teamId = read(join(dir, 'apple-team.txt'))?.trim() ?? ''
  if (!/^[A-Z0-9]{10}$/.test(teamId)) throw new Error('apple-team.txt에 10자리 팀 ID가 없다')
  return { keyId: name.slice(8, 18), teamId, key: privateKey(read(join(dir, name)) ?? '', name) }
}

export function readFirebaseKey(dir: string): FirebaseKey | undefined {
  const raw = read(join(dir, 'firebase.json'))
  if (raw === undefined) return undefined
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    json = undefined
  }
  const v = ServiceAccount.safeParse(json)
  if (!v.success) throw new Error('firebase.json이 서비스 계정 키가 아니다')
  return {
    project: v.data.project_id,
    email: v.data.client_email,
    key: privateKey(v.data.private_key, 'firebase.json'),
  }
}

const list = (dir: string): string[] => {
  try {
    return readdirSync(dir).sort()
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
}
const read = (path: string): string | undefined => {
  try {
    return readFileSync(path, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}
function privateKey(pem: string, name: string): KeyObject {
  try {
    return createPrivateKey(pem)
  } catch {
    throw new Error(`${name}의 키를 읽지 못했다`)
  }
}

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
function jwt(header: object, claims: object, key: KeyObject): string {
  const text = `${b64(header)}.${b64(claims)}`
  // ES256은 r과 s를 이어 붙인 서명을 쓴다. RSA는 이 설정을 쓰지 않는다.
  return `${text}.${sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
}

/** 알림을 눌렀을 때 앱이 열 곳. FCM이 글자만 받으므로 모두 글자다. id는 이 컴퓨터 안에서만 뜻이 있다. */
export function alertData(a: Alert): Record<string, string> {
  const session = a.session ?? a.chat
  return {
    kind: a.kind,
    ...(session ? { hostId: session.hostId, sessionId: session.sessionId } : {}),
    ...(a.space ? { space: a.space } : {}),
    ...(a.run ? { run: a.run } : {}),
  }
}

const isUrgent = (a: Alert) => a.kind === 'needsYou' || a.kind === 'inbox' || a.kind === 'test'
/** 같은 일의 알림은 하나로 겹친다. tag에는 세션 id가 들어 있고 APNs는 64바이트까지만 받아 줄여 쓴다. */
const collapse = (a: Alert) => createHash('sha256').update(a.tag).digest('base64url')

/** 폰 앱에 Apple과 Google을 거쳐 알린다. 두 회사가 내용을 볼 수 있으므로 종류와 Bot 이름만 보낸다. */
export class NativePush {
  private apple: { id: string; token: string; at: number } | undefined
  private google: { id: string; token: string; until: number } | undefined
  private readonly apns: Post
  private readonly fetch: typeof globalThis.fetch

  constructor(private readonly o: NativePushOptions) {
    this.apns = o.apns ?? postHttp2
    this.fetch = o.fetch ?? globalThis.fetch
  }

  /** 이 컴퓨터가 그 종류의 폰에 보낼 수 있는지. */
  ready(platform: AppPushInput['platform']): boolean {
    try {
      return !!(platform === 'ios' ? readAppleKey(this.o.keyDir) : readFirebaseKey(this.o.keyDir))
    } catch {
      return false
    }
  }

  async send(s: AppSub, a: Alert, timeoutMs: number): Promise<Sent> {
    try {
      return await (s.platform === 'ios' ? this.toApple(s, a, timeoutMs) : this.toGoogle(s, a, timeoutMs))
    } catch (e) {
      return { kind: 'failed', why: e instanceof Error ? e.message : String(e) }
    }
  }

  private async toApple(s: AppSub, a: Alert, timeoutMs: number): Promise<Sent> {
    const k = readAppleKey(this.o.keyDir)
    if (!k) return { kind: 'failed', why: 'APNs 키가 없다' }
    const headers = {
      authorization: `bearer ${this.appleToken(k)}`,
      'apns-topic': TOPIC,
      'apns-push-type': 'alert',
      'apns-priority': isUrgent(a) ? '10' : '5',
      'apns-expiration': String(Math.floor(this.o.now() / 1000) + 3600),
      'apns-collapse-id': collapse(a),
    }
    const body = JSON.stringify({
      aps: { alert: appAlertText(s.lang, a), sound: 'default', 'thread-id': a.kind },
      // expo-notifications는 body 아래의 것을 앱에 넘긴다.
      body: alertData(a),
    })
    // 개발용으로 설치한 앱의 토큰은 시험용 서버에서만 통한다. 어느 쪽인지 앱이 믿을 만하게 알지 못해 차례로 보낸다.
    for (const host of [APNS.production, APNS.sandbox]) {
      const r = await this.apns(`${host}/3/device/${s.token}`, headers, body, timeoutMs)
      if (r.status === 200) return { kind: 'ok' }
      const reason = reasonOf(r.body)
      if (r.status === 410) return { kind: 'gone' }
      if (reason !== 'BadDeviceToken')
        return { kind: 'failed', why: `APNs HTTP ${r.status}${reason ? ` ${reason}` : ''}` }
    }
    return { kind: 'gone' }
  }

  private appleToken(k: AppleKey): string {
    const id = `${k.teamId}/${k.keyId}`
    const now = this.o.now()
    if (!this.apple || this.apple.id !== id || now - this.apple.at >= JWT_MS)
      this.apple = {
        id,
        at: now,
        token: jwt({ alg: 'ES256', kid: k.keyId }, { iss: k.teamId, iat: Math.floor(now / 1000) }, k.key),
      }
    return this.apple.token
  }

  private async toGoogle(s: AppSub, a: Alert, timeoutMs: number): Promise<Sent> {
    const k = readFirebaseKey(this.o.keyDir)
    if (!k) return { kind: 'failed', why: 'Firebase 키가 없다' }
    const token = await this.googleToken(k, timeoutMs)
    const r = await this.fetch(`https://fcm.googleapis.com/v1/projects/${k.project}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        message: {
          token: s.token,
          notification: appAlertText(s.lang, a),
          data: alertData(a),
          android: {
            priority: isUrgent(a) ? 'HIGH' : 'NORMAL',
            ttl: '3600s',
            notification: { tag: collapse(a), channel_id: 'default' },
          },
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    })
    if (r.ok) return { kind: 'ok' }
    const text = await r.text()
    if (text.includes('UNREGISTERED')) return { kind: 'gone' }
    // 접근 토큰이 거절되면 다음에 새로 받는다.
    if (r.status === 401) this.google = undefined
    return { kind: 'failed', why: `FCM HTTP ${r.status}` }
  }

  private async googleToken(k: FirebaseKey, timeoutMs: number): Promise<string> {
    const id = `${k.project}/${k.email}`
    const now = this.o.now()
    if (this.google?.id === id && now < this.google.until) return this.google.token
    const iat = Math.floor(now / 1000)
    const scope = 'https://www.googleapis.com/auth/firebase.messaging'
    const assertion = jwt(
      { alg: 'RS256', typ: 'JWT' },
      { iss: k.email, scope, aud: TOKEN_URL, iat, exp: iat + 3600 },
      k.key,
    )
    const r = await this.fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    })
    if (!r.ok) throw new Error(`Google 인증 HTTP ${r.status}`)
    const v = z.object({ access_token: z.string().min(1), expires_in: z.number() }).safeParse(await r.json())
    if (!v.success) throw new Error('Google 인증 답이 예상과 다르다')
    this.google = { id, token: v.data.access_token, until: now + (v.data.expires_in - 300) * 1000 }
    return this.google.token
  }
}

function reasonOf(body: string): string {
  try {
    const v = JSON.parse(body) as { reason?: unknown }
    return typeof v.reason === 'string' ? v.reason.slice(0, 60) : ''
  } catch {
    return ''
  }
}

/** APNs는 HTTP/2만 받는다. Node의 fetch는 HTTP/1.1이라 따로 보낸다. */
export const postHttp2: Post = (url, headers, body, timeoutMs) =>
  new Promise((resolve, reject) => {
    const { origin, pathname } = new URL(url)
    const session = connect(origin)
    const timer = setTimeout(() => session.destroy(new Error('APNs 시간 초과')), timeoutMs)
    const fail = (e: Error) => {
      clearTimeout(timer)
      session.destroy()
      reject(e)
    }
    session.on('error', fail)
    const req = session.request({ ...headers, ':method': 'POST', ':path': pathname })
    let status = 0
    let text = ''
    req.setEncoding('utf8')
    req.on('response', (h) => (status = Number(h[':status'] ?? 0)))
    req.on('data', (d: string) => (text += d))
    req.on('error', fail)
    req.on('end', () => {
      clearTimeout(timer)
      session.close()
      if (status) resolve({ status, body: text })
      else reject(new Error('APNs가 답하지 않았다'))
    })
    req.end(body)
  })
