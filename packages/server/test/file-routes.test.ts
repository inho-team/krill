import { OrcaRpcError, SAFE_WRITE_CAPABILITY, SendOutcomeUnknown, UnexpectedOrcaResponse } from '@pitter/orca-client'
import { FilePath } from '@pitter/protocol'
import { afterEach, expect, test } from 'vitest'
import { fakeOrca } from './fake-orca.js'
import { startTestServer } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})
const WT = 'repo::/p/a wt'

async function rig(files: Partial<ReturnType<typeof fakeOrca>['deps']['files']> = {}, caps = [SAFE_WRITE_CAPABILITY]) {
  const t = await startTestServer({ files: { ...fakeOrca().deps.files, ...files } })
  close = t.server.close
  const headers = { ...t.auth, 'content-type': 'application/json' }
  const body = JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' })
  const added = await fetch(`${t.server.url}/api/v1/hosts`, { method: 'POST', headers, body })
  const { id } = (await added.json()) as { id: string }
  Object.assign(t.fake.conns[0]!.state, { capabilities: caps })
  const base = `${t.server.url}/api/v1/hosts/${id}/files`
  return {
    read: async (path: string) =>
      (await fetch(`${base}/read?worktree=${encodeURIComponent(WT)}&path=${path}`, { headers })).json(),
    raw: (name: string, a: object, signal: AbortSignal) =>
      fetch(`${base}/${name}`, { method: 'POST', headers, body: JSON.stringify(a), signal }),
    post: async (name: string, a: object) => {
      const r = await fetch(`${base}/${name}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ worktree: WT, ...a }),
      })
      return { status: r.status, body: (await r.json()) as Record<string, unknown> }
    },
  }
}
const edit = { path: 'a.md', content: 'x\n', version: 'v1' }

test('읽은 판으로 저장하고, 바뀐 파일이면 저장하지 않았다고 답한다', async () => {
  const sent: unknown[] = []
  const { post } = await rig({
    write: async (_c, wt, a) => {
      sent.push([wt, a])
      return a.version === 'v1' ? { state: 'saved', version: 'v2' } : { state: 'conflict', reason: 'changed' }
    },
  })
  expect(await post('write', edit)).toEqual({ status: 200, body: { state: 'saved', version: 'v2' } })
  expect((await post('write', { ...edit, version: 'old' })).body).toEqual({ state: 'conflict', reason: 'changed' })
  expect(sent[0]).toEqual([WT, edit])
})

test('조건부 저장을 모르는 orca에서는 고칠 수 있는 판을 주지 않는다', async () => {
  const { read } = await rig({}, ['files.write.disk-precondition.v1'])
  const file = await read('a.md')
  expect(file).toMatchObject({ content: 'a\n', locked: 'update' })
  expect(file).not.toHaveProperty('version')
})

test('저장 답을 잃었거나 답을 읽지 못하면 결과를 모른다고 답한다', async () => {
  const fail = async (e: Error) => {
    const { post } = await rig({
      write: async () => {
        throw e
      },
    })
    const r = await post('write', edit)
    await close?.()
    close = undefined
    return r
  }
  const m = 'files.writeIfUnchanged'
  for (const e of [new SendOutcomeUnknown(m, new Error('끊김')), new UnexpectedOrcaResponse(m, {}, [])])
    expect(await fail(e)).toMatchObject({ status: 502, body: { code: 'outcome_unknown' } })
  expect(await fail(new OrcaRpcError(m, 'runtime_error', 'EACCES'))).toMatchObject({ body: { code: 'orca_error' } })
})

test('워크트리 밖과 .git은 orca에 보내지 않는다', async () => {
  let calls = 0
  const { post } = await rig({
    write: async () => {
      calls++
      return { state: 'saved', version: 'v' }
    },
  })
  const bad = [
    '',
    '/etc/x',
    '../x',
    'a/../../x',
    'a\\..\\x',
    './a',
    'a//b',
    'a/',
    'C:\\x',
    'c:x',
    '.git/config',
    '.GIT/x',
    'a\0b',
  ]
  for (const path of bad) expect((await post('write', { ...edit, path })).status, path).toBe(400)
  expect(calls).toBe(0)
  for (const path of ['a b/한글 #1.md', '.gitignore', '..a/b..', '.github/x.yml'])
    expect(FilePath.safeParse(path).success, path).toBe(true)
})

test('만들기·이름 바꾸기·지우기를 넘기고, 밖을 가리키는 경로는 받지 않는다', async () => {
  const sent: unknown[] = []
  const { post } = await rig({
    create: async (_c, wt, path) => (sent.push(['create', wt, path]), { state: 'exists' }),
    rename: async (_c, wt, a) => (sent.push(['rename', wt, a]), { state: 'done' }),
    remove: async (_c, wt, a) => void sent.push(['remove', wt, a]),
  })
  expect(await post('create', { path: 'a.md' })).toEqual({ status: 200, body: { state: 'exists' } })
  expect((await post('rename', { from: 'a.md', to: 'b/c.md' })).body).toEqual({ state: 'done' })
  expect((await post('delete', { path: 'b', folder: true })).body).toEqual({ state: 'done' })
  expect(sent).toEqual([
    ['create', WT, 'a.md'],
    ['rename', WT, { from: 'a.md', to: 'b/c.md' }],
    ['remove', WT, { path: 'b', folder: true }],
  ])
  const refused = [
    ['create', { path: '../a' }],
    ['rename', { from: 'a.md', to: '/etc/x' }],
    ['rename', { from: '.git/config', to: 'a' }],
    ['delete', { path: '', folder: true }],
    ['delete', { path: 'a' }],
  ] as const
  for (const [name, a] of refused) expect((await post(name, a)).status).toBe(400)
  expect(sent).toHaveLength(3)
})

test('지우기의 답을 잃으면 결과를 모른다고 답한다', async () => {
  const { post } = await rig({
    remove: async () => {
      throw new SendOutcomeUnknown('files.delete', new Error('closed'))
    },
  })
  expect(await post('delete', { path: 'a', folder: false })).toMatchObject({
    status: 502,
    body: { code: 'outcome_unknown' },
  })
})

test('화면이 찾기를 끊으면 기기의 찾기도 멈춘다', async () => {
  let started!: () => void
  const running = new Promise<void>((r) => (started = r))
  let stopped!: () => void
  const aborted = new Promise<void>((r) => (stopped = r))
  const { raw } = await rig({
    search: (_c, _wt, _a, signal) =>
      new Promise((_done, fail) => {
        started()
        signal!.addEventListener('abort', () => (stopped(), fail(new Error('aborted'))))
      }),
  })
  const stop = new AbortController()
  const a = { worktree: WT, query: 'x', caseSensitive: false, wholeWord: false, regex: false }
  const asked = raw('search', a, stop.signal)
  await running
  stop.abort()
  await expect(asked).rejects.toThrow()
  await aborted
})

test('포맷은 파일을 쓰지 않으며 외부 경로와 실행 명령은 받지 않는다', async () => {
  const requests: unknown[] = []
  const { post } = await rig({
    format: async (_c, wt, a) => {
      requests.push([wt, a])
      return { kind: 'formatted', text: 'a = 1' }
    },
  })
  const input = { path: 'a.toml', content: 'a=1' }
  expect(await post('format', input)).toEqual({ status: 200, body: { kind: 'formatted', text: 'a = 1' } })
  for (const patch of [{ path: '../a' }, { path: '.git/config' }, { command: 'other' }, { version: 'v1' }])
    expect((await post('format', { ...input, ...patch })).status).toBe(400)
  expect(requests).toEqual([[WT, input]])
})
