import { afterEach, expect, test, vi } from 'vitest'
import type { Member, TeamsSnapshot, WorkflowsSnapshot, WorkflowNode } from '@pitter/protocol'
import { chat } from '../src/channels/channel-chat.js'
import { startTestServer } from './helpers.js'
vi.mock('../src/channels/channel-chat.js', () => ({ chat: vi.fn() }))
let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
})
test('팀별 프로세스를 분리하고 스페이스 없이 두 팀과 지정 봇이 결과를 전달한다', async () => {
  const t = await startTestServer({})
  close = t.server.close
  const req = async (path: string, body?: unknown, method = body ? 'POST' : 'GET') => {
    const response = await fetch(t.server.url + '/api/v1/' + path, {
      method,
      headers: { ...t.auth, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    expect(response.status).toBe(200)
    return (await response.json()) as TeamsSnapshot & WorkflowsSnapshot
  }
  // 비서가 늘 목록 끝에 있다.
  const person = async (name: string) => (await req('members', { name, engine: 'codex' })).members.at(-2)!.id
  const a = await person('디자인'),
    b = await person('개발'),
    c = await person('검수')
  const team = async (name: string, leadId: string) =>
    (await req('teams', { name, memberIds: [leadId], leadId, color: 'blue' })).teams.at(-1)!.id
  const ui = await team('UI', a),
    dev = await team('Dev', b)
  const owner = { scope: 'team', ownerId: ui }
  const create = 'workflows/ensure'
  const base = (await req(create, owner)).workflows[0]!
  const nodes: WorkflowNode[] = [{ id: 's', title: '시작', kind: 'trigger.manual', config: {}, x: 0, y: 0, sub: '' }]
  for (const who of ['team:' + ui, 'team:' + dev, c])
    nodes.push({
      id: String(nodes.length),
      title: '확인',
      kind: 'agent.assign',
      config: { who, chatOnly: true },
      x: 10,
      y: 10,
      sub: '',
    })
  const process = {
    name: '인수인계',
    nodes,
    edges: nodes.slice(1).map((n, i) => ({ id: 'e' + i, from: nodes[i]!.id, to: n.id })),
  }
  const w = (await req(create, { ...owner, process })).workflows.at(-1)!
  expect(w).toMatchObject({ process: true, on: false })
  await req(create, { ...owner, process: { ...process, name: '업무2' } })
  expect((await req(create, owner)).workflows).toHaveLength(3)
  await req('teams/' + ui, { workflow: 'blank' }, 'PATCH')
  const flows = (await req('workflows')).workflows
  expect(flows.find((x) => x.id === base.id)?.nodes).toHaveLength(1)
  expect(flows.find((x) => x.id === w.id)).toEqual(w)
  vi.mocked(chat).mockResolvedValueOnce('시안123').mockResolvedValueOnce('개발456').mockResolvedValueOnce('완료')
  await req('workflows/' + w.id + '/run', {})
  await vi.waitFor(async () =>
    expect((await req('workflows')).runs[0]).toMatchObject({
      status: 'done',
      replies: [{ name: '디자인' }, { name: '개발' }, { name: '검수' }],
    }),
  )
  expect(vi.mocked(chat).mock.calls[1]?.[2]).toContain('시안123')
  expect(vi.mocked(chat).mock.calls[2]?.[2]).toContain('개발456')
  vi.mocked(chat)
    .mockClear()
    .mockResolvedValueOnce('초안')
    .mockResolvedValueOnce('검토')
    .mockResolvedValueOnce('> @개발 인용\n```\n@개발 예시\n```\n@Dev 재검토 부탁합니다')
    .mockResolvedValueOnce('@디자인 다시 확인하세요')
    .mockResolvedValueOnce('@개발 재검토 부탁합니다!')
  await req('workflows/' + w.id + '/run', {})
  await vi.waitFor(async () =>
    expect((await req('workflows')).runs.find((x) => x.number === 2)).toMatchObject({
      status: 'done',
      followUpStop: 'duplicate',
      replies: [
        { name: '디자인' },
        { name: '개발' },
        { name: '검수' },
        { name: '개발', requestedBy: '검수', question: '재검토 부탁합니다' },
        { name: '디자인', requestedBy: '개발' },
      ],
    }),
  )
  expect(chat).toHaveBeenCalledTimes(5)
  expect(vi.mocked(chat).mock.calls[4]?.[2]).toContain('다시 확인하세요')
  vi.mocked(chat).mockClear().mockResolvedValue('@개발 재검토')
  await req('workflows/' + w.id, { ...process, followUps: false }, 'PUT')
  await req('workflows/' + w.id + '/run', {})
  await vi.waitFor(async () => expect((await req('workflows')).runs.find((x) => x.number === 3)?.status).toBe('done'))
  expect(chat).toHaveBeenCalledTimes(3)
  await req('workflows/' + w.id, { ...process, followUps: true }, 'PUT')
  vi.mocked(chat)
    .mockClear()
    .mockImplementation(async (m) =>
      (m as Member).id === a
        ? '@개발 다음 질문' + vi.mocked(chat).mock.calls.length
        : '@디자인 추가 질문' + vi.mocked(chat).mock.calls.length,
    )
  await req('workflows/' + w.id + '/run', {})
  await vi.waitFor(async () =>
    expect((await req('workflows')).runs.find((x) => x.number === 4)).toMatchObject({
      status: 'done',
      followUpStop: 'limit',
    }),
  )
  expect(chat).toHaveBeenCalledTimes(9)
  let signal: AbortSignal | undefined
  vi.mocked(chat)
    .mockClear()
    .mockResolvedValueOnce('1')
    .mockResolvedValueOnce('2')
    .mockResolvedValueOnce('@개발 검토 요청')
    .mockImplementationOnce(async (_m, _effort, _prompt, s) => {
      signal = s
      return new Promise<string>((resolve) => s.addEventListener('abort', () => resolve('late')))
    })
  await req('workflows/' + w.id + '/run', {})
  await vi.waitFor(() => expect(signal).toBeDefined())
  const run = (await req('workflows')).runs.find((x) => x.number === 5)!
  expect(run.followUp).toMatchObject({ from: '검수', to: '개발', number: 1 })
  await req('runs/' + run.id + '/cancel', {})
  expect(signal?.aborted).toBe(true)
  const canceled = (await req('workflows')).runs.find((x) => x.id === run.id)!
  expect(canceled.status).toBe('canceled')
  expect(canceled.replies).toHaveLength(3)
  await req('teams/' + ui, undefined, 'DELETE')
  expect((await req('workflows')).workflows).toHaveLength(0)
})
