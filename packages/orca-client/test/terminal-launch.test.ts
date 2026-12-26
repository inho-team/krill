import { beforeEach, expect, test, vi } from 'vitest'
import { launchTerminalAgent, terminalLaunchSupport } from '../src/terminal-launch.js'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../src/rpc.js', () => ({ callOrca: rpc }))
const base = ['agent.launch.v2', 'agent.launch.surface.v1', 'agent.launch.prompt-carry.v1']
const caps = [...base, 'agent.launch.draft-prompt.v1']
const request = {
  agent: 'claude' as const,
  text: 'first line\n$(echo test)',
  worktreeId: 'w',
  model: 'opus',
  effort: 'high',
}
const result = { worktreeId: 'w', outcome: { kind: 'terminal', handle: 'new' } }
beforeEach(() => rpc.mockReset())

test('does not start a terminal if the host may ignore the launch environment or the draft', async () => {
  for (const c of base) expect(terminalLaunchSupport(caps.filter((x) => x !== c))).toBeUndefined()
  expect(terminalLaunchSupport(base)).toBe('submit')
  await expect(launchTerminalAgent({}, base, request)).rejects.toThrow()
  expect(rpc).not.toHaveBeenCalled()
})
test.each(['claude', 'codex', 'gemini'] as const)(
  'passes the first %s message once, apart from the shell command',
  async (agent) => {
    const delivery = agent === 'claude' ? 'draft' : 'submit'
    rpc.mockResolvedValue({ ...result, prompt: { delivery, outcome: 'handed-to-terminal' } })
    await expect(launchTerminalAgent({}, caps, { ...request, agent })).resolves.toEqual({
      terminalId: 'new',
      delivered: true,
    })
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc.mock.calls[0]!.slice(1, 3)).toEqual([
      'agent.launch',
      {
        agent,
        surface: 'terminal',
        target: { kind: 'existing', worktree: 'id:w' },
        sessionOptions: { model: 'opus', effort: 'high' },
        prompt: { text: request.text, delivery },
      },
    ])
  },
)
test('does not repeat the same request even if the response is uncertain, and preserves the original terminal address', async () => {
  for (const prompt of [
    undefined,
    { delivery: 'draft', outcome: 'not-delivered' },
    { delivery: 'draft', outcome: 'unconfirmed' },
    { delivery: 'submit', outcome: 'handed-to-terminal' },
  ]) {
    rpc.mockResolvedValueOnce({ ...result, prompt, warning: 'check' })
    expect(await launchTerminalAgent({}, caps, request)).toEqual({
      terminalId: 'new',
      delivered: false,
      warning: 'check',
    })
  }
  expect(rpc).toHaveBeenCalledTimes(4)
  rpc.mockResolvedValueOnce({ ...result, worktreeId: 'other' })
  await expect(launchTerminalAgent({}, caps, request)).rejects.toThrow('worktree')
})
