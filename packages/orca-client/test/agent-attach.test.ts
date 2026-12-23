import { beforeEach, expect, test, vi } from 'vitest'

const calls: { method: string; params: Record<string, unknown> }[] = []
let refuse: Record<string, unknown> | undefined
vi.mock('../src/rpc.js', async (orig) => {
  const real = await orig<typeof import('../src/rpc.js')>()
  return {
    ...real,
    ensureClientHome: () => {},
    callOrcaRaw: async (_c: unknown, method: string, params: Record<string, unknown>) => {
      calls.push({ method, params })
      if (refuse) return { id: 'x', ok: true, result: { ok: false, refusal: refuse } }
      return {
        id: 'x',
        ok: true,
        result: { ok: true, uploadId: 'up', path: `/o/agent-session-attachments/s/${calls[0]!.params.name as string}` },
      }
    },
  }
})
const { attachAgentFiles, createAgentSession, createEmptyAgentSession, setAgentOption } =
  await import('../src/agent-session.js')
const { AutoPermissionUnavailable } = await import('../src/errors.js')
const { agentPermissionModes } = await import('../src/agent-permissions.js')
const { fileReference, splitReferences } = await import('../src/agent-files.js')
const { mapAgentItem } = await import('../src/agent-items.js')

beforeEach(() => {
  calls.length = 0
  refuse = undefined
})
const attach = (name: string, bytes = Buffer.from('x'), text = '봐 줘') => {
  calls.length = 0
  return attachAgentFiles({}, { sessionId: 's', text, files: [{ name, bytes }] })
}

test('그림은 그림으로, 다른 파일은 글 끝에 참조로 붙인다', async () => {
  expect(await attach('a.PNG')).toEqual({ text: '봐 줘', images: ['/o/agent-session-attachments/s/a.PNG'] })
  expect(await attach('b.heic')).toEqual({ text: '봐 줘\n\n@/o/agent-session-attachments/s/b.heic', images: [] })
  expect((await attach('요금 표.pdf', undefined, '')).text).toBe('@"/o/agent-session-attachments/s/요금 표.pdf"')
})

test('빈 파일도 빈 조각을 한 번 보낸다', async () => {
  await attach('empty.txt', Buffer.alloc(0))
  expect(calls.map((c) => c.method.split('.')[1])).toEqual(['uploadStart', 'uploadAppend', 'uploadCommit'])
  expect(calls[1]!.params).toEqual({ uploadId: 'up', offset: 0, contentBase64: '' })
})

test('받은 말에서 첨부 참조를 떼어 이름만 보이고, 사용자가 적은 참조는 그대로 둔다', () => {
  for (const name of ['a.txt', '요금 표.pdf', 'say "hi".md']) {
    const text = `고쳐 줘\n\n${fileReference(`/o/agent-session-attachments/s/${name}`)}`
    expect(splitReferences(text)).toEqual({ text: '고쳐 줘', files: [name] })
  }
  const win = fileReference('C:\\Users\\me\\agent-session-attachments\\s\\a.txt')
  expect(splitReferences(win)).toEqual({ text: '', files: ['a.txt'] })
  expect(splitReferences('이 파일 봐 줘\n@/p/src/a.ts')).toEqual({ text: '이 파일 봐 줘\n@/p/src/a.ts', files: [] })
  const body = {
    kind: 'message',
    role: 'user',
    blocks: [
      { type: 'text', text: '둘 다\n\n@/o/agent-session-attachments/s/a.txt' },
      { type: 'image-ref', path: '/o/agent-session-attachments/s/b.png' },
    ],
  }
  expect(mapAgentItem({ itemId: 'i', revision: 1, body })).toMatchObject({ text: '둘 다', files: ['b.png', 'a.txt'] })
})

test('새 채팅에 권한만 고르면 기기의 기본 모델은 바꾸지 않는다', async () => {
  await createAgentSession({}, { worktreeId: 'w', agent: 'claude', text: 'hi', permissionMode: 'ask' })
  expect(calls[0]!.params.options).toEqual({ permissionMode: 'ask' })
  expect(calls[0]!.params).not.toHaveProperty('optionsMode')
  await createEmptyAgentSession(
    {},
    { sessionId: 's', worktreeId: 'w', agent: 'claude', model: 'opus', effort: 'low', permissionMode: 'auto' },
  )
  expect(calls[1]!.params).toMatchObject({
    optionsMode: 'replace-model-selection',
    options: { model: 'opus', effort: 'low', permissionMode: 'auto' },
  })
})

test('고를 수 있는 권한은 도구와 orca에 따라 다르다', () => {
  const caps = ['agent-session.permission-modes.v1']
  expect(agentPermissionModes('claude', caps)).toContain('accept-edits')
  expect(agentPermissionModes('codex', caps)).toEqual(['ask', 'auto', 'full-access'])
  expect(agentPermissionModes('pi', caps)).toEqual([])
  expect(agentPermissionModes('claude', [])).toEqual([])
})

test('자동 승인을 쓸 수 없다는 거절만 따로 알리고, 다른 거절은 그대로 올린다', async () => {
  refuse = { code: 'x', message: 'no', details: { reason: 'autoPermissionUnavailable' } }
  await expect(setAgentOption({}, 's', 1, 'permissionMode', 'auto')).rejects.toBeInstanceOf(AutoPermissionUnavailable)
  refuse = { code: 'agent_session_busy', message: 'busy' }
  await expect(setAgentOption({}, 's', 1, 'permissionMode', 'ask')).rejects.toThrow(/setOption: agent_session_busy/)
})
