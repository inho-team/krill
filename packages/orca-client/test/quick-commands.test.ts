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
    { kind: 'shell', label: '기존', enter: true, text: 'pwd' },
    shell,
  ])
  call.mockResolvedValueOnce(QuickList.parse({ terminalQuickCommands: [other] }))
  await expect(quickCommands({} as never, shell)).rejects.toThrow('저장된 빠른 명령')
})
