import { beforeEach, expect, test, vi } from 'vitest'
import { launchTerminalAgent, terminalLaunchSupport } from '../src/terminal-launch.js'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../src/rpc.js', () => ({ callOrca: rpc }))
const base = ['agent.launch.v2', 'agent.launch.surface.v1', 'agent.launch.prompt-carry.v1']
const caps = [...base, 'agent.launch.draft-prompt.v1']
const request = {
  agent: 'claude' as const,
  text: '첫 줄\n$(echo test)',
  worktreeId: 'w',
  model: 'opus',
  effort: 'high',
}
const result = { worktreeId: 'w', outcome: { kind: 'terminal', handle: 'new' } }
beforeEach(() => rpc.mockReset())

test('호스트가 실행 환경이나 초안을 무시할 수 있으면 터미널을 시작하지 않는다', async () => {
  for (const c of base) expect(terminalLaunchSupport(caps.filter((x) => x !== c))).toBeUndefined()
  expect(terminalLaunchSupport(base)).toBe('submit')
  await expect(launchTerminalAgent({}, base, request)).rejects.toThrow()
  expect(rpc).not.toHaveBeenCalled()
})
test.each(['claude', 'codex', 'gemini'] as const)('%s의 첫 메시지는 셸 명령과 분리해 한 번만 넘긴다', async (agent) => {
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
})
test('응답이 불확실해도 같은 요청을 반복하지 않고 원래 터미널 주소를 보존한다', async () => {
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
  await expect(launchTerminalAgent({}, caps, request)).rejects.toThrow('워크트리')
})
