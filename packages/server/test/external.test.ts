import { randomBytes } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { connect as tcp, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LOCAL_PREFERENCES } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { connect, pair, pushed, start } from './external-fixture.js'
import { TOKEN } from './helpers.js'

test('enable runs tailscale serve on 47843 only and reports url', async () => {
  const t = await start()
  const s = await t.enable()
  expect(s).toMatchObject({ enabled: true, tailscale: 'ok', url: 'https://mac.tail1.ts.net:47843' })
  expect(t.runs).toContainEqual(['serve', '--bg', '--https=47843', `http://127.0.0.1:${s.port}`])
  await t.local('/api/v1/remote', { method: 'PATCH', body: JSON.stringify({ enabled: false }) })
  expect(t.runs.at(-1)).toEqual(['serve', '--https=47843', 'off'])
})

test('external port rejects session token', async () => {
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  expect((await fetch(`${ext}/api/v1/hosts`, { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(401)
  expect(await connect(`ws://127.0.0.1:${port}/api/v1/ws?token=${TOKEN}`, { origin: ext })).toEqual({ status: 401 })
  // 웹 파일과 등록 화면은 인증 없이 준다(webRoot가 없는 시험에서는 404).
  expect((await fetch(`${ext}/api/v1/whoami`)).status).toBe(401)
})

test('external serves sw.js and manifest with no-cache', async () => {
  const root = mkdtempSync(join(tmpdir(), 'krill-web-'))
  writeFileSync(join(root, 'index.html'), '<!doctype html>')
  writeFileSync(join(root, 'sw.js'), 'self.addEventListener("fetch", () => {})')
  writeFileSync(join(root, 'manifest.webmanifest'), '{"name":"krill"}')
  const t = await start('ok', root)
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  // 서비스 워커·매니페스트는 등록 전에도 받아야 하고, 새 빌드가 바로 보이도록 캐시하지 않는다.
  const sw = await fetch(`${ext}/sw.js`)
  expect(sw.status).toBe(200)
  expect(sw.headers.get('cache-control')).toBe('no-cache')
  const m = await fetch(`${ext}/manifest.webmanifest`)
  expect(m.status).toBe(200)
  expect(m.headers.get('cache-control')).toBe('no-cache')
  expect(m.headers.get('content-type')).toMatch(/^application\/manifest\+json/)
})

test('external serves html shell with no-cache so new builds show up', async () => {
  const root = mkdtempSync(join(tmpdir(), 'krill-web-'))
  writeFileSync(join(root, 'index.html'), '<!doctype html>')
  const t = await start('ok', root)
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  for (const path of ['/', '/index.html', '/pair']) {
    const r = await fetch(`${ext}${path}`)
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('no-cache')
  }
})

test('claim sets httpOnly secure cookie and device can use api', async () => {
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  const { r, cookie } = await pair(t, ext)
  expect(r.status).toBe(200)
  // 등록 응답도 whoami와 같다(폰 크기 안내 문구가 바로 맞게).
  expect(await r.json()).toEqual({
    kind: 'device',
    deviceName: 'iPhone',
    keepPhoneSize: false,
    restoreMinutes: 5,
    appApi: 1,
  })
  const set = r.headers.get('set-cookie') ?? ''
  expect(set).toMatch(/pitter_device=/)
  expect(set).toMatch(/HttpOnly/)
  expect(set).toMatch(/Secure/)
  expect(set).toMatch(/SameSite=Strict/)
  expect((await fetch(`${ext}/api/v1/hosts`, { headers: { cookie } })).status).toBe(200)
  // 이름을 바꾸기 전에 등록한 폰은 옛 쿠키를 보낸다.
  const old = cookie.replace('pitter_device', 'krill_device')
  expect((await fetch(`${ext}/api/v1/hosts`, { headers: { cookie: old } })).status).toBe(200)
  expect(await (await fetch(`${ext}/api/v1/whoami`, { headers: { cookie } })).json()).toEqual({
    kind: 'device',
    deviceName: 'iPhone',
    keepPhoneSize: false,
    restoreMinutes: 5,
    appApi: 1,
  })
  expect(await (await t.local('/api/v1/whoami')).json()).toEqual({ kind: 'local' })
  // 폰도 채팅 그림을 본다(모르는 기기라 404지만 경로는 있다).
  const visual = await fetch(`${ext}/api/v1/hosts/none/visual?session=s&file=a.html`, { headers: { cookie } })
  expect(await visual.json()).toMatchObject({ code: 'host_not_found' })
  // 원격 설정·기기 관리는 추가 잠금을 풀어야 한다(remote-admin.test.ts).
  expect((await fetch(`${ext}/api/v1/devices`, { headers: { cookie } })).status).toBe(403)
})

test('ws on external port needs device cookie and same origin', async () => {
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  const { cookie } = await pair(t, ext)
  const url = `ws://127.0.0.1:${port}/api/v1/ws`
  expect(await connect(url, { origin: ext })).toEqual({ status: 401 })
  expect(await connect(url, { origin: 'https://evil.example', cookie })).toEqual({ status: 403 })
  const ok = await connect(url, { origin: 'https://mac.tail1.ts.net:47843', cookie })
  expect(ok.status).toBe('open')
  if (ok.status === 'open') ok.ws.close()
})

test('revoked device is rejected and its socket closes', async () => {
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  const { cookie } = await pair(t, ext)
  const ok = await connect(`ws://127.0.0.1:${port}/api/v1/ws`, { origin: ext, cookie })
  if (ok.status !== 'open') throw new Error('열리지 않음')
  const closed = new Promise((r) => ok.ws.once('close', r))
  const [d] = (await (await t.local('/api/v1/devices')).json()) as { id: string }[]
  expect((await t.local(`/api/v1/devices/${d!.id}`, { method: 'DELETE' })).status).toBe(200)
  await closed
  expect((await fetch(`${ext}/api/v1/hosts`, { headers: { cookie } })).status).toBe(401)
})

test('missing tailscale reports missing and keeps local working', async () => {
  const t = await start('missing')
  const s = await t.enable()
  expect(s).toMatchObject({ enabled: true, tailscale: 'missing' })
  expect((await t.local('/api/v1/hosts')).status).toBe(200)
})

/** 닫기 프레임에 답하지 않는 날 WebSocket 클라이언트(ws 라이브러리는 자동으로 답한다). */
async function rawWs(port: number, origin: string, cookie: string) {
  const sock: Socket = tcp(port, '127.0.0.1')
  await new Promise((r) => sock.once('connect', r))
  sock.write(
    [
      'GET /api/v1/ws HTTP/1.1',
      `Host: 127.0.0.1:${port}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}`,
      'Sec-WebSocket-Version: 13',
      `Origin: ${origin}`,
      `Cookie: ${cookie}`,
      '',
      '',
    ].join('\r\n'),
  )
  await new Promise<void>((resolve) =>
    sock.once('data', (d) => (String(d).startsWith('HTTP/1.1 101') ? resolve() : null)),
  )
  const closed = new Promise((r) => sock.once('close', r))
  /** 가린(masked) 텍스트 프레임 하나를 보낸다. */
  const send = (text: string) => {
    const body = Buffer.from(text)
    const mask = randomBytes(4)
    const head =
      body.length < 126
        ? Buffer.from([0x81, 0x80 | body.length])
        : Buffer.from([0x81, 0x80 | 126, body.length >> 8, body.length & 255])
    sock.write(Buffer.concat([head, mask, Buffer.from(body.map((b, i) => b ^ mask[i % 4]!))]))
  }
  return { sock, closed, send }
}

test('revoked device socket stops input and is dropped even if client ignores close', async () => {
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  const host = (await (
    await t.local('/api/v1/hosts', {
      method: 'POST',
      body: JSON.stringify({ name: 'mini', pairingCode: 'orca://pair?x' }),
    })
  ).json()) as { id: string }
  const { cookie } = await pair(t, ext)
  const raw = await rawWs(port!, ext, cookie)
  const [d] = (await (await t.local('/api/v1/devices')).json()) as { id: string }[]
  expect((await t.local(`/api/v1/devices/${d!.id}`, { method: 'DELETE' })).status).toBe(200)
  // 클라이언트가 닫기에 답하지 않고 입력을 보낸다.
  raw.send(JSON.stringify({ v: 1, type: 'terminal.input', hostId: host.id, terminalId: 'term-1', data: 'rm -rf /\r' }))
  await new Promise((r) => setTimeout(r, 100))
  expect(t.fake.sent).toEqual([])
  await Promise.race([raw.closed, new Promise((_, no) => setTimeout(() => no(new Error('끊기지 않음')), 3000))])
})

test('device cannot add or remove hosts while locked', async () => {
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  const { cookie } = await pair(t, ext)
  const h = { cookie, 'content-type': 'application/json' }
  const body = JSON.stringify({ name: 'x', pairingCode: 'orca://pair?x' })
  expect((await fetch(`${ext}/api/v1/hosts`, { method: 'POST', headers: h, body })).status).toBe(403)
  expect((await fetch(`${ext}/api/v1/hosts/local`, { method: 'POST', headers: h, body })).status).toBe(403)
  expect((await fetch(`${ext}/api/v1/hosts/abc`, { method: 'DELETE', headers: h })).status).toBe(403)
  expect((await fetch(`${ext}/api/v1/hosts/abc/daemon`, { method: 'PUT', headers: h, body })).status).toBe(403)
  expect((await fetch(`${ext}/api/v1/hosts/abc/daemon/update`, { method: 'POST', headers: h })).status).toBe(403)
  expect((await fetch(`${ext}/api/v1/hosts/abc/daemon/screen`, { method: 'PUT', headers: h, body })).status).toBe(403)
  expect((await fetch(`${ext}/api/v1/hosts`, { headers: h })).status).toBe(200)
})

test('device can commit from the phone changes screen', async () => {
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  const host = (await (
    await t.local('/api/v1/hosts', {
      method: 'POST',
      body: JSON.stringify({ name: 'mini', pairingCode: 'orca://pair?x' }),
    })
  ).json()) as { id: string }
  const { cookie } = await pair(t, ext)
  const r = await fetch(`${ext}/api/v1/hosts/${host.id}/git/action`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ worktree: 'wt-1', action: { op: 'commit', message: 'm' } }),
  })
  expect(r.status).toBe(200)
})

test('device session always attaches terminals at phone size', async () => {
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  const host = (await (
    await t.local('/api/v1/hosts', {
      method: 'POST',
      body: JSON.stringify({ name: 'mini', pairingCode: 'orca://pair?x' }),
    })
  ).json()) as { id: string }
  const { cookie } = await pair(t, ext)
  const ok = await connect(`ws://127.0.0.1:${port}/api/v1/ws`, { origin: ext, cookie })
  if (ok.status !== 'open') throw new Error('열리지 않음')
  const viewports: unknown[] = []
  t.fake.deps.updateViewport = async (...a: unknown[]) => {
    viewports.push(a.slice(1))
    return {}
  }
  // 넓은 화면(가로 폰·태블릿)이 phone 표시 없이 붙어도 폰 크기로 맞춘다.
  ok.ws.send(
    JSON.stringify({
      v: 1,
      type: 'terminal.attach',
      reqId: 'r',
      hostId: host.id,
      terminalId: 'term-1',
      cols: 100,
      rows: 30,
    }),
  )
  await new Promise((r) => setTimeout(r, 100))
  ok.ws.send(
    JSON.stringify({ v: 1, type: 'terminal.resize', hostId: host.id, terminalId: 'term-1', cols: 110, rows: 30 }),
  )
  await new Promise((r) => setTimeout(r, 100))
  const fits = t.fake.agentCalls.filter((c) => c.method === 'resizeForClient').map((c) => c.args)
  expect(fits).toEqual([
    ['term-1', { cols: 100, rows: 30 }],
    ['term-1', { cols: 110, rows: 30 }],
  ])
  expect(viewports).toEqual([])
  ok.ws.close()
})

test('device can read and change shared settings and read usage', async () => {
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  const host = (await (
    await t.local('/api/v1/hosts', {
      method: 'POST',
      body: JSON.stringify({ name: 'mini', pairingCode: 'orca://pair?x' }),
    })
  ).json()) as { id: string }
  const { cookie } = await pair(t, ext)
  const r = await fetch(`${ext}/api/v1/settings`, {
    method: 'PATCH',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ theme: 'light' }),
  })
  expect(r.status).toBe(200)
  expect(await (await t.local('/api/v1/settings')).json()).toMatchObject({ theme: 'light' })
  expect((await fetch(`${ext}/api/v1/hosts/${host.id}/usage`, { headers: { cookie } })).status).toBe(200)
})

test('폰에는 기기 설정 경로가 없고 맥 창 전용 설정은 바꾸지 못한다', async () => {
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  const { id } = (await (
    await t.local('/api/v1/hosts', {
      method: 'POST',
      body: JSON.stringify({ name: 'mini', pairingCode: 'orca://pair?x' }),
    })
  ).json()) as { id: string }
  const { cookie } = await pair(t, ext)
  const phone = (path: string, method = 'GET', body?: unknown) =>
    fetch(`${ext}${path}`, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  for (const path of [
    'preferences',
    'launch-preferences',
    'launch-preferences/details/claude',
    'launch-preferences/chat-permissions',
    'quick-commands',
    'cleanup-rules',
    'terminal-shell',
    'device-tools/mcp',
    'device-tools/ssh',
  ])
    expect((await phone(`/api/v1/hosts/${id}/${path}`)).status, path).toBe(404)
  for (const path of ['preferences', 'speech/settings', 'device-tools'])
    expect((await phone(`/api/v1/hosts/${id}/${path}`, 'PATCH', {})).status, path).toBe(404)
  for (const key of LOCAL_PREFERENCES) {
    const before = await (await t.local('/api/v1/settings')).json()
    const next = { [key]: !before[key], theme: 'light' }
    expect((await phone('/api/v1/settings', 'PATCH', next)).status, key).toBe(400)
    expect(await (await t.local('/api/v1/settings')).json()).toEqual(before)
  }
  const saved = await t.local('/api/v1/settings', {
    method: 'PATCH',
    body: JSON.stringify({ skipDeleteAutomationConfirm: true }),
  })
  expect(await saved.json()).toMatchObject({ skipDeleteAutomationConfirm: true })
})

test('phone can create teams, members and tickets and move tickets', async () => {
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  const { cookie } = await pair(t, ext)
  const post = (path: string, body: unknown, method = 'POST') =>
    fetch(`${ext}${path}`, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  expect((await post('/api/v1/teams', { name: 'QA', color: 'green' })).status).toBe(200)
  const m = (await (await post('/api/v1/members', { name: '하린', engine: 'gemini' })).json()) as {
    members: { id: string }[]
  }
  const r = await post('/api/v1/tickets', { title: 'Check GUI', assigneeId: m.members[0]!.id })
  expect(r.status).toBe(200)
  const id = ((await r.json()) as { tickets: { id: string }[] }).tickets[0]!.id
  const moved = await post(`/api/v1/tickets/${id}`, { status: 'review' }, 'PATCH')
  expect(((await moved.json()) as { tickets: { status: string }[] }).tickets[0]!.status).toBe('review')
  const wf = await post('/api/v1/workflows/ensure', { scope: 'member', ownerId: m.members[0]!.id })
  expect(((await wf.json()) as { workflows: { name: string }[] }).workflows[0]!.name).toBe('Personal routine')
})

test('폰은 푸시를 구독하고 시험 알림을 받으며, 기기를 해제하면 구독도 지운다', async () => {
  const { createECDH } = await import('node:crypto')
  const t = await start()
  const { port } = await t.enable()
  const ext = `http://127.0.0.1:${port}`
  expect((await fetch(`${ext}/api/v1/push`)).status).toBe(401)
  const { cookie } = await pair(t, ext)
  const h = { cookie, 'content-type': 'application/json' }
  const s0 = (await (await fetch(`${ext}/api/v1/push`, { headers: h })).json()) as {
    publicKey: string
    subscribed: boolean
  }
  expect(s0.subscribed).toBe(false)
  expect(Buffer.from(s0.publicKey, 'base64url').length).toBe(65)
  expect((await fetch(`${ext}/api/v1/push/test`, { method: 'POST', headers: h })).status).toBe(400)
  const e = createECDH('prime256v1')
  e.generateKeys()
  const body = {
    endpoint: 'https://push.test/abc',
    keys: { p256dh: e.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') },
    lang: 'ko',
  }
  expect((await fetch(`${ext}/api/v1/push/subscribe`, { method: 'POST', headers: h, body: '{}' })).status).toBe(400)
  const s1 = await fetch(`${ext}/api/v1/push/subscribe`, { method: 'POST', headers: h, body: JSON.stringify(body) })
  expect(await s1.json()).toMatchObject({ subscribed: true })
  pushed.length = 0
  expect((await fetch(`${ext}/api/v1/push/test`, { method: 'POST', headers: h })).status).toBe(200)
  expect(pushed).toEqual(['https://push.test/abc'])
  // 맥 창(세션 토큰)에는 폰 푸시 경로가 없다.
  expect((await t.local('/api/v1/push')).status).toBe(404)
  const [d] = (await (await t.local('/api/v1/devices')).json()) as { id: string }[]
  await t.local(`/api/v1/devices/${d!.id}`, { method: 'DELETE' })
  pushed.length = 0
  const { cookie: c2 } = await pair(t, ext)
  const s2 = (await (await fetch(`${ext}/api/v1/push`, { headers: { cookie: c2 } })).json()) as { subscribed: boolean }
  expect(s2.subscribed).toBe(false)
})
