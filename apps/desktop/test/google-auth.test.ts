import { test, expect, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { googleAuth } from '../src/google-auth.js'

test('checks the state and PKCE of the approval request, encrypts tokens, and refreshes after a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-google-'))
  try {
    const file = join(dir, 'auth')
    let challenge = ''
    const pages: string[] = []
    const request = vi.fn(async (_url: string, options: RequestInit) => {
      const form = new URLSearchParams(String(options.body))
      if (form.has('refresh_token')) {
        expect(form.get('refresh_token')).toBe('refresh-secret')
        return Response.json({ access_token: 'renewed', expires_in: 3600 })
      }
      expect(createHash('sha256').update(form.get('code_verifier')!).digest('base64url')).toBe(challenge)
      expect(form.get('code')).toBe('example')
      return Response.json({ refresh_token: 'refresh-secret', access_token: 'first', expires_in: 3600 })
    })
    const options = {
      file,
      request,
      cipher: {
        seal: async (text: string) => Buffer.from(text).reverse(),
        open: async (data: Buffer) => data.reverse().toString(),
      },
      credentials: async () => ({ client_id: 'test.apps.googleusercontent.com', client_secret: 'client' }),
      open: async (url: string) => {
        const q = new URL(url).searchParams
        challenge = q.get('code_challenge')!
        const redirect = q.get('redirect_uri')
        expect((await fetch(redirect + '?code=bad&state=bad')).status).toBe(400)
        const done = await fetch(redirect + '?code=example&state=' + q.get('state'))
        expect(done.status).toBe(200)
        pages.push(await done.text())
      },
    }
    await googleAuth({ ...options, file: join(dir, 'korean'), ko: () => true }).connect()
    const a = googleAuth(options)
    await a.connect()
    await expect
      .poll(() => pages)
      .toEqual([
        'Pitter 앱에서 연결 결과를 확인해 주세요. 이 창은 닫아도 됩니다.',
        'Check the connection result in the Pitter app. You can close this window.',
      ])
    expect(await a.token()).toBe('first')
    request.mockClear()
    expect(readFileSync(file).includes('refresh-secret')).toBe(false)
    // After a restart, what was read is locked again with the current key (moves files locked with the key from the krill days).
    const seal = vi.fn(async (text: string) => Buffer.from(`new key ${text}`).reverse())
    const b = googleAuth({ ...options, cipher: { ...options.cipher, seal } })
    expect(await Promise.all([b.token(), b.token()])).toEqual(['renewed', 'renewed'])
    await expect.poll(() => readFileSync(file).reverse().toString()).toMatch(/^new key .*refresh-secret/)
    expect(seal).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(1)
    await b.disconnect()
    expect(existsSync(file)).toBe(false)
    await expect(b.token()).rejects.toThrow()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('stops saving when the keychain does not respond and discards a late result', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-google-'))
  const file = join(dir, 'auth')
  const pending = Promise.withResolvers<Buffer>()
  const started = Promise.withResolvers<void>()
  const auth = googleAuth({
    file,
    credentials: async () => ({ client_id: 'test.apps.googleusercontent.com', client_secret: 'test' }),
    open: async (url) => {
      const q = new URL(url).searchParams
      await fetch(q.get('redirect_uri') + '?code=example&state=' + q.get('state'))
    },
    request: async () => Response.json({ refresh_token: 'test', access_token: 'first', expires_in: 3600 }),
    cipher: {
      seal: () => {
        vi.useFakeTimers()
        started.resolve()
        return pending.promise
      },
      open: async () => '',
    },
  })
  try {
    const connecting = auth.connect().then(
      () => 'saved',
      () => 'failed',
    )
    await started.promise
    await vi.advanceTimersByTimeAsync(60001)
    pending.resolve(Buffer.from('late'))
    expect(await connecting).toBe('failed')
    expect(auth.status().connected).toBe(false)
    expect(existsSync(file)).toBe(false)
    await auth.disconnect()
  } finally {
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
  }
})
