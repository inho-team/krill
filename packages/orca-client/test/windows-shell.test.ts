import { expect, test, vi } from 'vitest'
import { createTerminal } from '../src/listing.js'
import { callOrca, type OrcaConnection } from '../src/rpc.js'
vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))
const rpc = vi.mocked(callOrca)
test.each([
  { shells: [], override: undefined },
  { shells: ['wsl.exe'], override: undefined },
  { shells: ['cmd.exe', 'powershell.exe'], override: 'pwsh.exe' },
])('워크트리가 허용한 셸만 terminal.create로 전달한다 $shells', async ({ shells, override }) => {
  rpc.mockClear()
  rpc.mockResolvedValueOnce({ shells }).mockResolvedValueOnce({ terminal: { handle: 'a' } })
  await createTerminal({} as OrcaConnection, 'work', 'tab', undefined, 'pwsh.exe')
  expect(rpc.mock.calls.map((c) => c.slice(1, 3))).toEqual([
    ['session.tabs.terminalShellChoices', { worktree: 'id:work' }],
    ['terminal.create', { worktree: 'id:work', title: 'tab', ...(override ? { shell: override } : {}) }],
  ])
})
