import { afterEach, expect, test, vi } from 'vitest'
import type { Member, TeamsSnapshot, WorkflowsSnapshot, WorkflowNode } from '@pitter/protocol'
import { chat } from '../src/channels/channel-chat.js'
import { startTestServer } from './helpers.js'
vi.mock('../src/channels/channel-chat.js', () => ({ chat: vi.fn() }))
let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
})
test('keeps processes separate per team, and two teams and a chosen bot pass results on without a space', async () => {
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
  // The assistant is always at the end of the list.
  const person = async (name: string) => (await req('members', { name, engine: 'codex' })).members.at(-2)!.id
  const a = await person('Design'),
    b = await person('Builder'),
    c = await person('Checker')
  const team = async (name: string, leadId: string) =>
    (await req('teams', { name, memberIds: [leadId], leadId, color: 'blue' })).teams.at(-1)!.id
  const ui = await team('UI', a),
    dev = await team('Dev', b)
  const owner = { scope: 'team', ownerId: ui }
  const create = 'workflows/ensure'
  const base = (await req(create, owner)).workflows[0]!
  const nodes: WorkflowNode[] = [{ id: 's', title: 'Start', kind: 'trigger.manual', config: {}, x: 0, y: 0, sub: '' }]
  for (const who of ['team:' + ui, 'team:' + dev, c])
    nodes.push({
      id: String(nodes.length),
      title: 'Check',
      kind: 'agent.assign',
      config: { who, chatOnly: true },
      x: 10,
      y: 10,
      sub: '',
    })
  const process = {
    name: 'Handover',
    nodes,
    edges: nodes.slice(1).map((n, i) => ({ id: 'e' + i, from: nodes[i]!.id, to: n.id })),
  }
  const w = (await req(create, { ...owner, process })).workflows.at(-1)!
  expect(w).toMatchObject({ process: true, on: false })
  await req(create, { ...owner, process: { ...process, name: 'Work 2' } })
  expect((await req(create, owner)).workflows).toHaveLength(3)
  await req('teams/' + ui, { workflow: 'blank' }, 'PATCH')
  const flows = (await req('workflows')).workflows
  expect(flows.find((x) => x.id === base.id)?.nodes).toHaveLength(1)
  expect(flows.find((x) => x.id === w.id)).toEqual(w)
  vi.mocked(chat).mockResolvedValueOnce('draft123').mockResolvedValueOnce('built456').mockResolvedValueOnce('done')
  await req('workflows/' + w.id + '/run', {})
  await vi.waitFor(async () =>
    expect((await req('workflows')).runs[0]).toMatchObject({
      status: 'done',
      replies: [{ name: 'Design' }, { name: 'Builder' }, { name: 'Checker' }],
    }),
  )
  expect(vi.mocked(chat).mock.calls[1]?.[2]).toContain('draft123')
  expect(vi.mocked(chat).mock.calls[2]?.[2]).toContain('built456')
  vi.mocked(chat)
    .mockClear()
    .mockResolvedValueOnce('First draft')
    .mockResolvedValueOnce('Reviewed')
    .mockResolvedValueOnce('> @Builder quoted\n```\n@Builder example\n```\n@Dev please review again')
    .mockResolvedValueOnce('@Design please look once more')
    .mockResolvedValueOnce('@Builder please review again!')
  await req('workflows/' + w.id + '/run', {})
  await vi.waitFor(async () =>
    expect((await req('workflows')).runs.find((x) => x.number === 2)).toMatchObject({
      status: 'done',
      followUpStop: 'duplicate',
      replies: [
        { name: 'Design' },
        { name: 'Builder' },
        { name: 'Checker' },
        { name: 'Builder', requestedBy: 'Checker', question: 'please review again' },
        { name: 'Design', requestedBy: 'Builder' },
      ],
    }),
  )
  expect(chat).toHaveBeenCalledTimes(5)
  expect(vi.mocked(chat).mock.calls[4]?.[2]).toContain('please look once more')
  vi.mocked(chat).mockClear().mockResolvedValue('@Builder review again')
  await req('workflows/' + w.id, { ...process, followUps: false }, 'PUT')
  await req('workflows/' + w.id + '/run', {})
  await vi.waitFor(async () => expect((await req('workflows')).runs.find((x) => x.number === 3)?.status).toBe('done'))
  expect(chat).toHaveBeenCalledTimes(3)
  await req('workflows/' + w.id, { ...process, followUps: true }, 'PUT')
  vi.mocked(chat)
    .mockClear()
    .mockImplementation(async (m) =>
      (m as Member).id === a
        ? '@Builder next question' + vi.mocked(chat).mock.calls.length
        : '@Design another question' + vi.mocked(chat).mock.calls.length,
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
    .mockResolvedValueOnce('@Builder please review')
    .mockImplementationOnce(async (_m, _effort, _prompt, s) => {
      signal = s
      return new Promise<string>((resolve) => s.addEventListener('abort', () => resolve('late')))
    })
  await req('workflows/' + w.id + '/run', {})
  await vi.waitFor(() => expect(signal).toBeDefined())
  const run = (await req('workflows')).runs.find((x) => x.number === 5)!
  expect(run.followUp).toMatchObject({ from: 'Checker', to: 'Builder', number: 1 })
  await req('runs/' + run.id + '/cancel', {})
  expect(signal?.aborted).toBe(true)
  const canceled = (await req('workflows')).runs.find((x) => x.id === run.id)!
  expect(canceled.status).toBe('canceled')
  expect(canceled.replies).toHaveLength(3)
  await req('teams/' + ui, undefined, 'DELETE')
  expect((await req('workflows')).workflows).toHaveLength(0)
})
