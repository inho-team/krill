import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { existsSync, readFileSync, rmSync, renameSync, writeFileSync } from 'node:fs'
import { CalendarAuthError, type GoogleAuth } from '@pitter/server'
import type { Cipher } from './login-store.js'

type Client = { client_id: string; client_secret: string }
type Credentials = Client & { refresh_token: string }
type Options = {
  file: string
  cipher?: Cipher
  credentials(): Promise<Client>
  open(url: string): Promise<void>
  request?: (url: string, options: RequestInit) => Promise<Response>
}
const scope = 'https://www.googleapis.com/auth/calendar.events.owned'
async function authorize(client: Client, open: Options['open']) {
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(48).toString('base64url')
  const result = Promise.withResolvers<string>()
  const server = createServer((req, res) => {
    const url = URL.parse(req.url ?? '/', 'http://127.0.0.1')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    if (req.method !== 'GET' || !url || url.pathname !== '/' || url.searchParams.get('state') !== state) {
      res.writeHead(400).end('Invalid OAuth response')
      return
    }
    const code = url.searchParams.get('code')
    res.end('Pitter 앱에서 연결 결과를 확인해 주세요. 이 창은 닫아도 됩니다.')
    if (code) result.resolve(code)
    else result.reject(new CalendarAuthError())
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const timer = setTimeout(() => result.reject(new CalendarAuthError()), 180000)
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new CalendarAuthError()
    const redirect_uri = 'http://127.0.0.1:' + address.port + '/'
    const params = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri,
      response_type: 'code',
      scope,
      access_type: 'offline',
      prompt: 'select_account consent',
      state,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    })
    void open('https://accounts.google.com/o/oauth2/v2/auth?' + params).catch(result.reject)
    const code = await result.promise
    return { code, code_verifier: verifier, redirect_uri, grant_type: 'authorization_code' }
  } finally {
    clearTimeout(timer)
    server.close()
    server.closeAllConnections()
  }
}
// 시스템 승인 창이 응답하지 않아도 다시 시도할 수 있도록 한다.
// 파일 쓰기는 이 함수가 성공한 뒤에만 실행해 늦은 응답이 새 연결을 덮어쓰지 않게 한다.
async function waitForStorage<T>(operation: Promise<T>): Promise<T> {
  const timeout = Promise.withResolvers<never>()
  const timer = setTimeout(() => timeout.reject(new Error('Credential storage timed out')), 60_000)
  try {
    return await Promise.race([operation, timeout.promise])
  } finally {
    clearTimeout(timer)
  }
}

export function googleAuth(o: Options): GoogleAuth {
  let saved: Credentials | undefined
  let cached: { access: string; until: number } | undefined
  let refreshing: Promise<string> | undefined
  let connecting = false
  let generation = 0
  const exchange = async (fields: Record<string, string>) => {
    const response = await (o.request ?? fetch)('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams(fields),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) throw new CalendarAuthError()
    const data = (await response.json()) as {
      access_token: string
      expires_in: number
      refresh_token?: string
      scope?: string
    }
    if (!data.access_token || !data.expires_in || (data.scope && !data.scope.split(' ').includes(scope)))
      throw new CalendarAuthError()
    return {
      token: { access: data.access_token, until: Date.now() + (data.expires_in - 60) * 1000 },
      refresh: data.refresh_token,
    }
  }
  const seal = async (record: Credentials, wanted: () => boolean) => {
    if (!o.cipher) return
    const encrypted = await waitForStorage(o.cipher.seal(JSON.stringify(record)))
    if (!wanted()) return
    const tmp = o.file + '.' + randomBytes(8).toString('hex')
    try {
      writeFileSync(tmp, encrypted, { mode: 0o600, flag: 'wx' })
      renameSync(tmp, o.file)
    } finally {
      rmSync(tmp, { force: true })
    }
  }
  const refresh = async () => {
    const current = generation
    let info = saved
    const fromFile = !info && !!o.cipher && existsSync(o.file)
    if (fromFile) info = JSON.parse(await waitForStorage(o.cipher!.open(readFileSync(o.file)))) as Credentials
    if (!info || current !== generation) throw new CalendarAuthError()
    const { token } = await exchange({ ...info, grant_type: 'refresh_token' })
    if (current !== generation) throw new CalendarAuthError()
    saved = info
    cached = token
    // 앱 이름이 krill일 때의 키로 잠겼을 수 있다. 지금 키로 다시 잠근다. 못 해도 다음에 다시 열 수 있다.
    if (fromFile) void seal(info, () => current === generation).catch(() => undefined)
    return token.access
  }
  return {
    status: () => ({ connected: !!saved || (!!o.cipher && existsSync(o.file)), temporary: !o.cipher }),
    async connect() {
      if (connecting || saved || (o.cipher && existsSync(o.file))) throw new CalendarAuthError()
      connecting = true
      try {
        const credentials = await o.credentials()
        const client = { client_id: credentials.client_id, client_secret: credentials.client_secret }
        if (!client.client_id?.endsWith('.apps.googleusercontent.com') || !client.client_secret)
          throw new CalendarAuthError()
        const { token, refresh } = await exchange({ ...client, ...(await authorize(client, o.open)) })
        if (!refresh) throw new CalendarAuthError()
        const record = { ...client, refresh_token: refresh }
        await seal(record, () => true)
        saved = record
        cached = token
      } finally {
        connecting = false
      }
    },
    async disconnect() {
      if (connecting) throw new CalendarAuthError()
      if (o.cipher) rmSync(o.file, { force: true })
      generation++
      cached = undefined
      saved = undefined
    },
    async token() {
      if (cached && cached.until > Date.now()) return cached.access
      return (refreshing ??= refresh().finally(() => {
        refreshing = undefined
      }))
    },
  }
}
