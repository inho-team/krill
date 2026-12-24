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
