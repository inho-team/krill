import type { Alert, AppPushInput } from '@pitter/protocol'
import { appAlertText } from '@pitter/protocol'
import { createHash, createPrivateKey, sign, type KeyObject } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { connect } from 'node:http2'
import { join } from 'node:path'
import * as z from 'zod'

/** The phone app's identifier. APNs uses it to tell which app a notification is for. */
const TOPIC = 'dev.pitter.mobile'
const APNS = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' } as const
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
/** Apple refuses tokens renewed more often than every 20 minutes or used for more than an hour. */
const JWT_MS = 40 * 60_000

export type AppSub = AppPushInput & { deviceId: string; createdAt: number }
/** The result of sending. gone means that phone no longer receives, so its registration is deleted. */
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
   * Folder for the keys issued by the user.
   * AuthKey_<key ID>.p8 (the name as received from Apple), apple-team.txt (team ID), firebase.json (service account key).
   */
  keyDir: string
  /** APNs (HTTP/2). Replaced in tests. */
  apns?: Post
  fetch?: typeof globalThis.fetch
  now(): number
}

/** Reads the keys in the folder. undefined if missing, an error if present but unusable. Key contents are left out of errors. */
export function readAppleKey(dir: string): AppleKey | undefined {
  const name = list(dir).find((f) => /^AuthKey_[A-Z0-9]{10}\.p8$/.test(f))
  if (!name) return undefined
  const teamId = read(join(dir, 'apple-team.txt'))?.trim() ?? ''
  if (!/^[A-Z0-9]{10}$/.test(teamId)) throw new Error('apple-team.txt has no 10-character team ID')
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
  if (!v.success) throw new Error('firebase.json is not a service account key')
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
    throw new Error(`could not read the ${name} key`)
  }
}

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
function jwt(header: object, claims: object, key: KeyObject): string {
  const text = `${b64(header)}.${b64(claims)}`
  // ES256 uses a signature with r and s joined. RSA ignores this setting.
  return `${text}.${sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
}

/** Where the app opens when a notification is pressed. FCM takes only strings, so all are strings. The id has meaning only on this computer. */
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
/** Notifications about the same thing collapse into one. tag contains the session id, and APNs takes only up to 64 bytes, so it is shortened. */
const collapse = (a: Alert) => createHash('sha256').update(a.tag).digest('base64url')

/** Notifies the phone app through Apple and Google. Both companies can see the content, so only the kind and the bot's name are sent. */
export class NativePush {
  private apple: { id: string; token: string; at: number } | undefined
  private google: { id: string; token: string; until: number } | undefined
  private readonly apns: Post
  private readonly fetch: typeof globalThis.fetch

  constructor(private readonly o: NativePushOptions) {
    this.apns = o.apns ?? postHttp2
    this.fetch = o.fetch ?? globalThis.fetch
  }

  /** Whether this computer can send to that kind of phone. */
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
    if (!k) return { kind: 'failed', why: 'there is no APNs key' }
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
      // expo-notifications passes what is under body to the app.
      body: alertData(a),
    })
    // A token from a development install works only on the test server. The app cannot reliably tell which it is, so try them in turn.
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
    if (!k) return { kind: 'failed', why: 'there is no Firebase key' }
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
    // If the access token is refused, get a new one next time.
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
    if (!r.ok) throw new Error(`Google authentication HTTP ${r.status}`)
    const v = z.object({ access_token: z.string().min(1), expires_in: z.number() }).safeParse(await r.json())
    if (!v.success) throw new Error('unexpected Google authentication response')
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

/** APNs accepts only HTTP/2. Node's fetch is HTTP/1.1, so send it separately. */
export const postHttp2: Post = (url, headers, body, timeoutMs) =>
  new Promise((resolve, reject) => {
    const { origin, pathname } = new URL(url)
    const session = connect(origin)
    const timer = setTimeout(() => session.destroy(new Error('APNs timed out')), timeoutMs)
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
      else reject(new Error('APNs did not answer'))
    })
    req.end(body)
  })
