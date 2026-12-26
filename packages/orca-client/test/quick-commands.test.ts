import { expect, test, vi, beforeEach } from 'vitest'
import { QuickChange, type QuickCommand } from '@pitter/protocol'
import { callOrca, type OrcaConnection } from '../src/rpc.js'
import { orcaQuickCommands } from '../src/quick-commands.js'
vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))
const rpc = vi.mocked(callOrca)
const conn = {} as OrcaConnection
const row = { id: 's', label: 'Example', command: 'pwd', appendEnter: false, scope: { type: 'global' } }
const terminal: QuickCommand = {
  id: 's',
  label: 'Example',
  projectId: null,
  text: 'pwd',
  kind: 'terminal',
  enter: false,
}
beforeEach(() => rpc.mockReset())
test('saves only one command and keeps prompts of other projects', async () => {
  const prompt = {
    id: 'p',
    action: 'agent-prompt',
    agent: 'codex',
    label: 'Review',
    prompt: 'review',
    scope: { type: 'repo', repoId: 'one' },
  }
  rpc
    .mockResolvedValueOnce({ terminalQuickCommands: [prompt] })
    .mockResolvedValueOnce({ terminalQuickCommands: [prompt, row] })
  const result = await orcaQuickCommands.change(conn, { before: null, next: terminal })
  expect(result.items).toEqual([
    { id: 'p', label: 'Review', kind: 'agent', agent: 'codex', projectId: 'one', text: 'review' },
    terminal,
  ])
  expect(rpc.mock.calls[1]?.[2]).toEqual({
    mutation: { type: 'upsert', command: { ...row, action: 'terminal-command' } },
  })
  expect(rpc.mock.calls.map((c) => c[1])).toEqual([
    'settings.getTerminalQuickCommands',
    'settings.updateTerminalQuickCommands',
  ])
})
test('does not delete a command changed on another device, and verifies the deletion too', async () => {
  rpc.mockResolvedValueOnce({ terminalQuickCommands: [{ ...row, appendEnter: true }] })
  await expect(orcaQuickCommands.change(conn, { before: terminal, next: null })).rejects.toThrow('was changed')
  expect(rpc).toHaveBeenCalledTimes(1)
  rpc.mockResolvedValueOnce({ terminalQuickCommands: [row] }).mockResolvedValueOnce({ terminalQuickCommands: [] })
  expect((await orcaQuickCommands.change(conn, { before: terminal, next: null })).items).toEqual([])
  expect(rpc.mock.calls[2]?.[2]).toEqual({ mutation: { type: 'delete', id: 's' } })
})
test('rejects a changed command ID, empty content and excessive length', () => {
  for (const patch of [
    { id: 'other' },
    { text: ' ' },
    { text: 'x'.repeat(4001) },
    { kind: 'agent', agent: 'codex', enter: false },
  ])
    expect(QuickChange.safeParse({ before: terminal, next: { ...terminal, ...patch } }).success).toBe(false)
  expect(
    QuickChange.safeParse({
      before: null,
      next: { kind: 'agent', agent: 'codex', id: 'p', label: 'p', projectId: null, text: '한'.repeat(90000) },
    }).success,
  ).toBe(false)
})
