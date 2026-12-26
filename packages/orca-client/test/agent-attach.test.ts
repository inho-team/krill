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
const attach = (name: string, bytes = Buffer.from('x'), text = 'please look') => {
  calls.length = 0
  return attachAgentFiles({}, { sessionId: 's', text, files: [{ name, bytes }] })
}

test('attaches images as images and other files as references at the end of the text', async () => {
  expect(await attach('a.PNG')).toEqual({ text: 'please look', images: ['/o/agent-session-attachments/s/a.PNG'] })
  expect(await attach('b.heic')).toEqual({ text: 'please look\n\n@/o/agent-session-attachments/s/b.heic', images: [] })
  expect((await attach('price list.pdf', undefined, '')).text).toBe('@"/o/agent-session-attachments/s/price list.pdf"')
})

test('an empty file also sends one empty chunk', async () => {
  await attach('empty.txt', Buffer.alloc(0))
  expect(calls.map((c) => c.method.split('.')[1])).toEqual(['uploadStart', 'uploadAppend', 'uploadCommit'])
  expect(calls[1]!.params).toEqual({ uploadId: 'up', offset: 0, contentBase64: '' })
})

test('strips attachment references from received text and shows only names, and keeps references the user typed', () => {
  for (const name of ['a.txt', 'price list.pdf', 'say "hi".md']) {
    const text = `please fix\n\n${fileReference(`/o/agent-session-attachments/s/${name}`)}`
    expect(splitReferences(text)).toEqual({ text: 'please fix', files: [name] })
  }
  const win = fileReference('C:\\Users\\me\\agent-session-attachments\\s\\a.txt')
  expect(splitReferences(win)).toEqual({ text: '', files: ['a.txt'] })
  expect(splitReferences('look at this file\n@/p/src/a.ts')).toEqual({
    text: 'look at this file\n@/p/src/a.ts',
    files: [],
  })
  const body = {
    kind: 'message',
    role: 'user',
    blocks: [
      { type: 'text', text: 'both\n\n@/o/agent-session-attachments/s/a.txt' },
      { type: 'image-ref', path: '/o/agent-session-attachments/s/b.png' },
    ],
  }
  expect(mapAgentItem({ itemId: 'i', revision: 1, body })).toMatchObject({ text: 'both', files: ['b.png', 'a.txt'] })
})

test("choosing only a permission for a new chat keeps the device's default model", async () => {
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

test('the available permissions depend on the tool and orca', () => {
  const caps = ['agent-session.permission-modes.v1']
  expect(agentPermissionModes('claude', caps)).toContain('accept-edits')
  expect(agentPermissionModes('codex', caps)).toEqual(['ask', 'auto', 'full-access'])
  expect(agentPermissionModes('pi', caps)).toEqual([])
  expect(agentPermissionModes('claude', [])).toEqual([])
})

test('reports only the refusal that auto-approval is unavailable separately, and passes other refusals on as is', async () => {
  refuse = { code: 'x', message: 'no', details: { reason: 'autoPermissionUnavailable' } }
  await expect(setAgentOption({}, 's', 1, 'permissionMode', 'auto')).rejects.toBeInstanceOf(AutoPermissionUnavailable)
  refuse = { code: 'agent_session_busy', message: 'busy' }
  await expect(setAgentOption({}, 's', 1, 'permissionMode', 'ask')).rejects.toThrow(/setOption: agent_session_busy/)
})
