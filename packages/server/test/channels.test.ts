import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { messageSession, type ChannelSnapshot, type TeamsSnapshot } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { startTestServer } from './helpers.js'

import { chat } from '../src/channels/channel-chat.js'
vi.mock('../src/channels/channel-chat.js', () => ({ chat: vi.fn() }))
let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})
async function setup(reply: (text: string) => string, hold?: Promise<void>, foreign = false) {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-channels-test-'))
  const options: unknown[] = []
  const sent = new Map<string, string>()
  const opened: string[] = []
  const t = await startTestServer(
    {
      createEmptyAgentSession: async (_c, a) => {
        options.push(a)
        opened.push(a.sessionId)
      },
      sendToAgent: async (_c, a) => {
        sent.set(a.id, a.text)
        return { sessionId: a.id, delivery: 'submitted' }
      },
      waitForAgent: async () => {
        await hold
        return { status: 'done', outcome: 'success', shared: false }
      },
      readAgent: async (_c, a) => {
        const text = foreign ? '별도 대화' : sent.get(a.id)!
        return {
          kind: 'chat',
          limited: false,
          entries: [
            { kind: 'message', role: 'user', text, shortened: false },
            { kind: 'message', role: 'assistant', text: reply(text), shortened: false },
          ],
        }
      },
    },
    { dataDir },
  )
  close = t.server.close
  const request = async (path: string, body?: unknown) =>
    fetch(t.server.url + '/api/v1/' + path, {
      headers: { ...t.auth, 'content-type': 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    })
  const json = async <T>(path: string, body?: unknown): Promise<T> => {
    const r = await request(path, body)
    expect(r.status).toBe(200)
    return (await r.json()) as T
  }
  const { id: hostId } = await json<{ id: string }>('hosts', { name: 'test', pairingCode: 'orca://pair?x' })
  await json('members', { name: '서하', engine: 'claude', model: 'test-model', instructions: 'lead instruction' })
  const { members } = await json<TeamsSnapshot>('members', { name: '태오', engine: 'codex' })
  const lead = members.find((m) => m.name === '서하')!
  const other = members.find((m) => m.name === '태오')!
  const ref = { hostId, worktreeId: 'test-tree' }
  const room = { name: 'test', leadId: lead.id, participants: [lead, other].map((m) => ({ memberId: m.id, ref })) }
  const channels = (action?: unknown) => json<ChannelSnapshot>('channels', action)
  const roomId = (await channels({ kind: 'room', room })).rooms[0]!.id
  const post = (text: string, threadId?: string) => ({ kind: 'post', text, threadId, id: randomUUID(), roomId })
  return {
    options,
    dataDir,
    request,
    post,
    channels,
    room,
    ref,
    lead,
    other,
    sent,
    opened,
    roomId,
    json,
    url: t.server.url,
  }
}
test('인증과 채널 경계를 검증하고 첫 요청, 멘션, 답글과 개인 대화를 분리한다', async () => {
  const t = await setup(() => '확인했어요.')
  expect((await fetch(t.url + '/api/v1/channels')).status).toBe(401)
  expect((await t.request('channels', t.post('@없는팀원 확인'))).status).toBe(400)
  const first = t.post('첫 요청')
  await t.channels(first)
  await t.channels(first)
  await t.channels(t.post('후속 요청', first.id))
  expect(t.opened).toHaveLength(1)
  expect([...t.sent.values()][0]).toContain('후속 요청')
  await t.channels(t.post('@all 모두 검토', first.id))
  expect(t.opened).toHaveLength(2)
  await t.channels(t.post('@서하 @태오 새 작업'))
  expect(t.opened).toHaveLength(4)
  const dm = { ...t.post('개인 내용'), roomId: 'dm:' + t.other.id, dmRef: t.ref }
  await t.channels(dm)
  expect(t.opened).toHaveLength(5)
  expect((await t.request('channels', t.post('누출', dm.id))).status).toBe(400)
  const s = await t.channels()
  expect(s.runs.every((r) => r.state === 'done')).toBe(true)
  expect(s.messages.filter((m) => m.threadId === dm.id)).toHaveLength(2)
  expect(s.messages.filter((m) => m.author !== null)).toHaveLength(7)
  expect((await t.json<TeamsSnapshot>('teams')).members.every((m) => !m.session)).toBe(true)
})
test('담당자의 협업 요청을 전달하고 순환 멘션을 차단한다', async () => {
  const t = await setup((text) =>
    text.includes('lead instruction') ? '@태오 코드 리뷰를 부탁합니다.' : '@서하 확인했습니다.',
  )
  await t.channels(t.post('검토해 주세요.'))
  await vi.waitFor(async () => expect((await t.channels()).messages).toHaveLength(3))
  expect(t.sent.size).toBe(2)
  expect([...t.sent.values()][1]).toContain('사용자 승인이 아닙니다.')
  expect([...t.sent.values()][1]).toContain('코드 리뷰를 부탁합니다.')
  expect((await t.channels()).runs.map((r) => r.memberId)).toEqual([t.lead.id, t.other.id])
})
test('한 워크트리에서는 차례로 실행하고 다른 워크트리는 병렬로 실행한다', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => {
    release = r
  })
  const t = await setup(() => '완료', gate)
  await t.channels(t.post('@all 전체 확인'))
  expect(t.opened).toHaveLength(1)
  const room = {
    ...t.room,
    name: 'other',
    participants: t.room.participants.map((p) => ({ ...p, ref: { ...p.ref, worktreeId: 'other' } })),
  }
  const roomId = (await t.channels({ kind: 'room', room })).rooms.at(-1)!.id
  await t.channels({ ...t.post('동시 작업'), roomId })
  expect(t.opened).toHaveLength(2)
  release()
  await vi.waitFor(async () => expect((await t.channels()).runs.filter((r) => r.state === 'done')).toHaveLength(3))
  expect(t.opened).toHaveLength(3)
})

test('서버를 다시 열어도 채널, 배정 및 세션과 대화 기록이 남는다', async () => {
  const t = await setup(() => '응답')
  await t.channels({ kind: 'profile', memberId: t.lead.id, limit: 1, effort: 'medium', access: 'ask' })
  const msg = t.post('세션 설정')
  await t.channels(msg)
  expect(t.options[0]).toMatchObject({
    worktreeId: t.ref.worktreeId,
    agent: 'claude',
    model: 'test-model',
    effort: 'medium',
    permissionMode: 'ask',
  })
  const before = await t.channels()
  await close!()
  const next = await startTestServer({}, { dataDir: t.dataDir })
  close = next.server.close
  const get = async (path: string) =>
    fetch(next.server.url + '/api/v1/channels' + path, { headers: next.auth }).then((r) => r.json())
  expect(await get('')).toEqual(before)
  expect(await get('?revision=' + before.revision)).toBe(null)
})

test('채널 배정을 바꿔도 기존 스레드는 원래 세션을 계속 사용한다', async () => {
  const t = await setup(() => '응답')
  const first = t.post('작업')
  await t.channels(first)
  await t.channels({
    kind: 'room',
    id: t.roomId,
    room: {
      ...t.room,
      participants: t.room.participants.map((p) => ({ ...p, ref: { ...p.ref, worktreeId: 'new-tree' } })),
    },
  })
  await t.channels(t.post('계속', first.id))
  await t.channels(t.post('새 작업'))
  expect(t.options).toHaveLength(2)
  expect(t.options[1]).toMatchObject({ worktreeId: 'new-tree' })
})

test('답 중간의 그림을 글과 나누고, 그림을 읽을 세션을 함께 남긴다', async () => {
  const t = await setup(() => '앞\n\n::orca-visual{file="a.html" title="표"}\n\n뒤')
  await t.channels(t.post('표로 보여 주세요.'))
  await vi.waitFor(async () => expect((await t.channels()).messages).toHaveLength(2))
  const answer = (await t.channels()).messages[1]!
  expect(answer.sessionId).toBe(t.opened[0])
  expect(answer.parts).toMatchObject([
    { kind: 'text' },
    { kind: 'visual', file: 'a.html', title: '표' },
    { kind: 'text' },
  ])
  expect([...t.sent.values()][0]).toContain('::orca-visual{')
})
test('다른 요청에 대한 답은 채널에 게시하거나 전달하지 않는다', async () => {
  const t = await setup(() => '@태오 다른 대화의 답', undefined, true)
  await t.channels(t.post('여기에서 물어본 질문'))
  const s = await t.channels()
  expect(s.messages).toHaveLength(1)
  expect(s.runs[0]?.state).toBe('unknown')
  expect(t.opened).toHaveLength(1)
})
test('동시 실행 한도가 같은 팀원의 서로 다른 워크트리에도 적용된다', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => {
    release = r
  })
  const t = await setup(() => '완료', gate)
  await t.channels({ kind: 'profile', memberId: t.lead.id, limit: 1, effort: '' })
  await t.channels(t.post('첫 실행'))
  const room = {
    ...t.room,
    name: 'second',
    participants: t.room.participants.map((p) => ({ ...p, ref: { ...p.ref, worktreeId: 'next' } })),
  }
  const roomId = (await t.channels({ kind: 'room', room })).rooms.at(-1)!.id
  const state = await t.channels({ ...t.post('다음 실행'), roomId })
  expect(state.runs.map((x) => x.state)).toEqual(['running', 'queued'])
  release()
  await vi.waitFor(async () => expect((await t.channels()).runs.map((x) => x.state)).toEqual(['done', 'done']))
})

test('스페이스 없이 봇이 스레드에서 협업하고 같은 요청은 반복하지 않는다', async () => {
  const t = await setup(() => '응답')
  vi.mocked(chat)
    .mockResolvedValueOnce('@태오 검토 부탁해요')
    .mockResolvedValueOnce('@서하 완료')
    .mockResolvedValue('확인')
  const room = { ...t.room, name: '영상제작', participants: t.room.participants.map((p) => ({ ...p, ref: null })) }
  const roomId = (await t.channels({ kind: 'room', room })).rooms.at(-1)!.id
  await t.channels({ ...t.post('대본 질문'), roomId })
  await vi.waitFor(async () => expect((await t.channels()).runs.map((r) => r.state)).toEqual(['done', 'done']))
  expect(vi.mocked(chat).mock.calls[0]?.[2]).toContain('lead instruction')
  expect(vi.mocked(chat).mock.calls[1]?.[2]).toContain('대본 질문')
  expect((await t.channels()).sessions).toHaveLength(0)
  await t.channels({ ...t.post('안녕'), roomId: 'dm:' + room.leadId, dmRef: undefined })
  expect(chat).toHaveBeenCalledTimes(3)
  await t.channels({ kind: 'room', id: roomId, room: { ...t.room, name: room.name } })
  expect(t.opened).toHaveLength(0)
  await t.channels({ ...t.post('새 요청'), roomId })
  expect(t.opened).toHaveLength(1)
})

test('채팅 요청을 한 번만 인계하고 결과를 같은 스레드에 쌓는다. DM의 중복 후보는 사용자가 선택한다', async () => {
  const t = await setup(() => '일반 답변')
  const mock = vi.mocked(chat).mockReset()
  const team = (
    await t.json<TeamsSnapshot>('teams', {
      name: '디자인',
      color: 'green',
      memberIds: [t.lead.id, t.other.id],
      leadId: t.lead.id,
    })
  ).teams[0]!
  const make = async (name: string, chatOnly = true) => {
    const node = (id: string, who: string) => ({
      id,
      kind: who ? 'agent.assign' : 'trigger.manual',
      title: id,
      x: 0,
      y: 0,
      sub: '',
      config: { who, chatOnly, instructions: '요청을 검토하세요' },
    })
    const process = {
      name,
      chatRule: name + ' 업무',
      nodes: [node('start', ''), node('one', t.lead.id), node('two', t.other.id)],
      edges: [
        { id: 'a', from: 'start', to: 'one' },
        { id: 'b', from: 'one', to: 'two' },
      ],
    }
    const w = (
      await t.json<{ workflows: { id: string }[] }>('workflows/ensure', { scope: 'team', ownerId: team.id, process })
    ).workflows.at(-1)!
    await t.json('workflows/' + w.id + '/on', { on: true })
    return w.id
  }
  const id = await make('화면 검토')
  mock.mockResolvedValueOnce('[1]').mockResolvedValueOnce('사용성 점검 완료').mockResolvedValueOnce('개선안 전달')
  const post = t.post('주문 화면을 점검해줘')
  await t.channels(post)
  await t.channels(post)
  await vi.waitFor(async () => expect((await t.channels()).runs[0]?.state).toBe('done'))
  const out = await t.channels()
  expect(out.runs).toHaveLength(1)
  expect(out.runs[0]?.flow).toMatchObject({ id, posted: 2 })
  expect(out.messages.map((m) => [m.threadId, m.text])).toEqual(
    [post.text, '사용성 점검 완료', '개선안 전달'].map((text) => [post.id, text]),
  )
  expect(mock.mock.calls[2]![2]).toContain(post.text)
  expect(mock.mock.calls[2]![2]).toContain('사용성 점검 완료')
  expect(t.opened).toHaveLength(0)
  await make('디자인 검토')
  const dm = (text: string) => ({ ...t.post(text), roomId: 'dm:' + t.lead.id })
  mock.mockResolvedValueOnce('[1,2]').mockResolvedValueOnce('답변1').mockResolvedValueOnce('답변2')
  await t.channels(dm('검토해줘'))
  await vi.waitFor(async () => expect((await t.channels()).runs.at(-1)?.choices).toHaveLength(2))
  const pick = { kind: 'choose', workflowId: id, runId: (await t.channels()).runs.at(-1)!.id }
  await t.channels(pick)
  expect((await t.request('channels', pick)).status).toBe(400)
  await vi.waitFor(async () => expect((await t.channels()).runs.at(-1)?.state).toBe('done'))
  mock.mockResolvedValueOnce('[]').mockResolvedValueOnce('안녕하세요')
  await t.channels(dm('안녕'))
  await vi.waitFor(async () => expect((await t.channels()).messages.at(-1)?.text).toBe('안녕하세요'))
  const workId = await make('워크트리 변경', false)
  const input = {
    name: '검토',
    nodes: [
      { id: 'one', kind: 'agent.assign', title: '담당', x: 30, y: 140, sub: '', config: { who: t.lead.id } },
      { id: 'start', kind: 'trigger.manual', title: '시작', x: 30, y: 30, sub: '', config: {} },
    ],
    edges: [{ id: 'e', from: 'start', to: 'one' }],
  }
  mock.mockResolvedValueOnce(
    JSON.stringify({ op: 'add', who: t.other.id, id: 'one', title: '검토', instructions: '결과 검토' }),
  )
  const draft = await t.json<typeof input>('channels/draft', { id: workId, input, request: '태오의 검토를 추가해 줘' })
  expect(draft.nodes.at(-1)?.config).toMatchObject({ who: t.other.id, chatOnly: true })
  expect(draft.edges.at(-1)?.from).toBe('one')
  expect(
    (await t.json<{ workflows: { id: string; name: string }[] }>('workflows')).workflows.find((w) => w.id === workId)
      ?.name,
  ).toBe('워크트리 변경')
  mock.mockResolvedValueOnce('[3]')
  await t.channels(dm('코드 변경'))
  await vi.waitFor(async () => expect((await t.channels()).runs.at(-1)?.choices?.[0]?.approval).toBe(true))
  const confirm = { kind: 'choose', workflowId: workId, runId: (await t.channels()).runs.at(-1)!.id }
  expect((await t.request('channels', confirm)).status).toBe(400)
  expect(t.opened).toHaveLength(0)
  await t.channels({ ...confirm, workspace: t.ref })
  await vi.waitFor(async () => expect((await t.channels()).runs.at(-1)?.state).toBe('done'))
  expect(new Set(t.opened).size).toBe(2)
  expect(t.options).toMatchObject([{ worktreeId: t.ref.worktreeId }, { worktreeId: t.ref.worktreeId }])
  expect(t.sent.get(t.opened[1]!)).toContain('일반 답변')
  const flowed = await t.channels()
  const opened = flowed.sessions.filter((s) => s.workflowRun)
  expect(opened).toHaveLength(2)
  // 단계마다 세션이 다르다. 답은 저마다 그 답을 쓴 세션으로 이어진다.
  const answers = flowed.messages.filter((m) => opened.some((s) => s.sessionId === m.sessionId))
  expect(answers.map((m) => messageSession(flowed, m)?.sessionId)).toEqual(opened.map((s) => s.sessionId))
})

test('완료된 작업에 재검수를 요청하면 원래 워크트리에서 검수부터 시작한다', async () => {
  const replies = ['구현', '[통과]\n확인', '[수정 1]\n소수 처리 오류', '수정했습니다', '[통과]\n재현되지 않음']
  const t = await setup(() => replies.shift()!)
  vi.mocked(chat).mockReset().mockResolvedValueOnce('[1]')
  const nodes = ['start', 'dev', 'qa'].map((id, i) => ({
    id,
    title: id,
    sub: '',
    x: 0,
    y: i * 110,
    kind: i ? 'agent.assign' : 'trigger.manual',
    config: { who: i === 1 ? t.lead.id : t.other.id, chatOnly: false, ...(i === 2 ? { reviewTargets: ['dev'] } : {}) },
  }))
  const process = {
    name: '검증',
    chatRule: '기능 구현',
    nodes,
    edges: [
      { id: 'a', from: 'start', to: 'dev' },
      { id: 'b', from: 'dev', to: 'qa' },
    ],
  }
  const w = (
    await t.json<{ workflows: { id: string }[] }>('workflows/ensure', { scope: 'member', ownerId: t.lead.id, process })
  ).workflows.at(-1)!
  await t.json('workflows/' + w.id + '/on', { on: true })
  const root = t.post('기능 구현')
  for (const request of [root, t.post('/재검수', root.id)]) {
    await t.channels(request)
    await vi.waitFor(async () => expect((await t.channels()).runs.at(-1)?.choices?.[0]?.id).toBe(w.id))
    const action = { kind: 'choose', runId: (await t.channels()).runs.at(-1)!.id, workflowId: w.id, workspace: t.ref }
    if (request !== root)
      expect(
        (await t.request('channels', { ...action, workspace: { ...t.ref, worktreeId: 'different' } })).status,
      ).toBe(400)
    await t.channels(action)
    await vi.waitFor(async () => expect((await t.channels()).runs.at(-1)?.state).toBe('done'))
  }
  const data = await t.channels()
  expect(t.opened).toHaveLength(5)
  expect(data.sessions.map((s) => s.memberId)).toEqual([t.lead.id, t.other.id, t.other.id, t.lead.id, t.other.id])
  expect(data.messages.at(-1)?.text).toContain('재검수 통과')
  expect(t.sent.get(t.opened[3]!)).toContain('소수 처리 오류')
})

test('선택한 팀에게만 협업을 넘기고 같은 요청에서 서로 다시 깨우지 않는다', async () => {
  const t = await setup((text) =>
    text.includes('lead instruction') ? '참고로 @all 은 예시입니다.\n@검토팀 확인해 주세요.' : '@서하 완료',
  )
  const team = (
    await t.json<TeamsSnapshot>('teams', { name: '검토팀', color: 'blue', memberIds: [t.other.id], leadId: t.other.id })
  ).teams[0]!
  await t.channels({ kind: 'room', id: t.roomId, room: { ...t.room, teamIds: [team.id], botIds: [t.lead.id] } })
  await t.channels(t.post('검토해 주세요'))
  await vi.waitFor(async () => expect((await t.channels()).messages).toHaveLength(3))
  const state = await t.channels()
  expect(state.runs.map((x) => x.memberId)).toEqual([t.lead.id, t.other.id])
  expect(state.messages[1]?.targets).toEqual([t.other.id])
  expect(state.messages[2]?.targets).toEqual([])
  expect([...t.sent.values()][1]).toContain('검토해 주세요')
})
test('전체 호출은 @all만 허용하고 일반 답글은 수신자 전체를 다시 깨우지 않는다', async () => {
  const t = await setup(() => '확인')
  for (const tag of ['@팀', '@전체', '@team'])
    expect((await t.request('channels', t.post(tag + ' 확인'))).status).toBe(400)
  const all = t.post('@all 검토')
  await t.channels(all)
  const follow = t.post('결과 정리', all.id)
  await t.channels(follow)
  const direct = t.post('@태오 확인')
  await t.channels(direct)
  const next = t.post('계속', direct.id)
  await t.channels(next)
  const state = await t.channels()
  const targets = (id: string) => state.messages.find((m) => m.id === id)?.targets
  expect(targets(all.id)).toEqual([t.lead.id, t.other.id])
  expect(targets(follow.id)).toEqual([t.lead.id])
  expect(targets(next.id)).toEqual([t.other.id])
})

test('Codex에서 지원하지 않는 편집 권한은 승인을 묻고 Claude의 설정은 유지한다', async () => {
  const t = await setup(() => '확인')
  for (const member of [t.lead, t.other]) {
    await t.channels({ kind: 'profile', memberId: member.id, limit: 1, effort: 'medium', access: 'accept-edits' })
    await t.channels(t.post('@' + member.name + ' 점검'))
  }
  await vi.waitFor(() => expect(t.options).toHaveLength(2))
  expect(t.options[0]).toMatchObject({ agent: 'claude', permissionMode: 'accept-edits' })
  expect(t.options[1]).toMatchObject({ agent: 'codex', permissionMode: 'ask' })
})
