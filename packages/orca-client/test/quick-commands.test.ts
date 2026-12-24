import { expect, test, vi } from 'vitest'
import { quickCommands, QuickList } from '../src/listing.js'

const call = vi.hoisted(() => vi.fn())
vi.mock('../src/rpc.js', () => ({ callOrca: call }))

test('호스트에는 새 명령 하나만 보내고 응답 목록에 그 ID가 있어야 저장을 확인한다', async () => {
  const other = { id: 'existing', label: '기존', command: 'pwd', appendEnter: true }
  call.mockImplementation(async (_conn, method, params) => {
    expect(method).toBe('settings.updateTerminalQuickCommands')
    expect(params).toEqual({
      mutation: {
        type: 'upsert',
        command: {
          id: expect.stringMatching(/^quick-command-/),
          label: '추가',
          scope: { type: 'repo', repoId: 'r' },
          command: 'echo ok',
          appendEnter: false,
        },
      },
    })
    return QuickList.parse({ terminalQuickCommands: [other, params.mutation.command] })
  })
  const shell = { kind: 'shell', label: '추가', text: 'echo ok', enter: false, repoId: 'r' } as const
  expect(await quickCommands({} as never, shell)).toEqual([
    { id: 'existing', kind: 'shell', label: '기존', enter: true, text: 'pwd' },
    { ...shell, id: expect.stringMatching(/^quick-command-/) },
  ])
  call.mockResolvedValueOnce(QuickList.parse({ terminalQuickCommands: [other] }))
  await expect(quickCommands({} as never, shell)).rejects.toThrow('저장된 빠른 명령')
})

test('같은 이름을 가진 두 명령 중 고른 ID만 수정하고 삭제한다', async () => {
  const before = { kind: 'shell', label: '작업', text: 'pwd', enter: true } as const
  const after = { kind: 'agent', label: '작업', text: '변경 요약', agent: 'codex' } as const
  const original = { id: 'a', label: '작업', command: 'pwd', appendEnter: true }
  const second = { ...original, id: 'b' }
  const edited = {
    id: 'b',
    label: '작업',
    scope: { type: 'global' },
    action: 'agent-prompt',
    agent: 'codex',
    prompt: '변경 요약',
  }
  let commands: unknown[] = [original, second]
  call.mockImplementation(async (_conn, method, params) => {
    if (method === 'settings.updateTerminalQuickCommands') {
      if (params.mutation.type === 'upsert') {
        expect(params.mutation.command).toEqual(edited)
        commands = [original, edited]
      } else {
        expect(params.mutation).toEqual({ type: 'delete', id: 'b' })
        commands = [original]
      }
    }
    return QuickList.parse({ terminalQuickCommands: commands })
  })
  const change = (from: typeof before | typeof after, to: typeof after | null) =>
    quickCommands({} as never, undefined, { id: 'b', before: from, after: to })
  expect(await change(before, after)).toEqual([
    { ...before, id: 'a' },
    { ...after, id: 'b' },
  ])
  await expect(change(before, null)).rejects.toThrow('변경')
  expect(await change(after, null)).toEqual([{ ...before, id: 'a' }])
  await expect(change(before, after)).rejects.toThrow('변경')
})

test('호스트가 이전 값을 그대로 돌려주면 수정과 삭제를 성공으로 처리하지 않는다', async () => {
  const before = { kind: 'shell', label: '작업', text: 'pwd', enter: true } as const
  call.mockResolvedValue([{ id: 'x', value: before }])
  for (const after of [null, { ...before, enter: false }]) {
    await expect(quickCommands({} as never, undefined, { id: 'x', before, after })).rejects.toThrow('저장된 빠른 명령')
  }
})
