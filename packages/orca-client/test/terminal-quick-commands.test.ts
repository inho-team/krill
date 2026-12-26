import { expect, test, vi } from 'vitest'
import { quickCommands, QuickList } from '../src/listing.js'

const call = vi.hoisted(() => vi.fn())
vi.mock('../src/rpc.js', () => ({ callOrca: call }))

test('sends only the one new command to the host, and confirms the save only if its ID is in the returned list', async () => {
  const other = { id: 'existing', label: 'Existing', command: 'pwd', appendEnter: true }
  call.mockImplementation(async (_conn, method, params) => {
    expect(method).toBe('settings.updateTerminalQuickCommands')
    expect(params).toEqual({
      mutation: {
        type: 'upsert',
        command: {
          id: expect.stringMatching(/^quick-command-/),
          label: 'Added',
          scope: { type: 'repo', repoId: 'r' },
          command: 'echo ok',
          appendEnter: false,
        },
      },
    })
    return QuickList.parse({ terminalQuickCommands: [other, params.mutation.command] })
  })
  const shell = { kind: 'shell', label: 'Added', text: 'echo ok', enter: false, repoId: 'r' } as const
  expect(await quickCommands({} as never, shell)).toEqual([
    { id: 'existing', kind: 'shell', label: 'Existing', enter: true, text: 'pwd' },
    { ...shell, id: expect.stringMatching(/^quick-command-/) },
  ])
  call.mockResolvedValueOnce(QuickList.parse({ terminalQuickCommands: [other] }))
  await expect(quickCommands({} as never, shell)).rejects.toThrow('saved quick command')
})

test('edits and deletes only the chosen ID of two commands with the same name', async () => {
  const before = { kind: 'shell', label: 'Task', text: 'pwd', enter: true } as const
  const after = { kind: 'agent', label: 'Task', text: 'summarize the changes', agent: 'codex' } as const
  const original = { id: 'a', label: 'Task', command: 'pwd', appendEnter: true }
  const second = { ...original, id: 'b' }
  const edited = {
    id: 'b',
    label: 'Task',
    scope: { type: 'global' },
    action: 'agent-prompt',
    agent: 'codex',
    prompt: 'summarize the changes',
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
  await expect(change(before, null)).rejects.toThrow('has changed')
  expect(await change(after, null)).toEqual([{ ...before, id: 'a' }])
  await expect(change(before, after)).rejects.toThrow('has changed')
})

test('does not treat an edit or deletion as successful if the host returns the previous value', async () => {
  const before = { kind: 'shell', label: 'Task', text: 'pwd', enter: true } as const
  call.mockResolvedValue([{ id: 'x', value: before }])
  for (const after of [null, { ...before, enter: false }]) {
    await expect(quickCommands({} as never, undefined, { id: 'x', before, after })).rejects.toThrow(
      'saved quick command',
    )
  }
})
