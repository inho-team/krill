import type { CliTask } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { doneTask as done, netError, REQUEST, rig, started, taskId as ID, work } from './helpers.js'

const BASE = 'http://127.0.0.1:47800/cli/v1'
const OTHER = '11111111-2222-4333-8444-555555555555'
const here = { cwd: '/p/krill/src', real: '/p/krill/src' }
const body = ['--body-file', '-']
const start = ['task', 'start', '--agent', 'codex', '--title', '로그인 고치기', ...body]
const send = ['task', 'send', ID, ...body]
const wait = ['task', 'wait', ID]

test('맡기기: 새 워크트리와 부른 쪽을 보내고 기다리지 말라고 알린다', async () => {
  const r = rig({ stdin: '할 일', me: 'me-1', reply: { started } })
  const argv = [...start, '--new', 'fix', '--from', 'r1::/p/krill', '--base', 'main', '--model', 'm1', '--host', 'mac']
  expect(await run(argv, r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/tasks` }])
  expect(r.calls[0]!.body).toEqual({
    requestId: REQUEST,
    title: '로그인 고치기',
    body: '할 일',
    agent: 'codex',
    model: 'm1',
    host: 'mac',
    fresh: { name: 'fix', from: 'r1::/p/krill', base: 'main' },
    from: { me: 'me-1', here },
  })
  expect(r.out()).toBe(
    `맡김: 끝나면 이 채팅으로 알린다. 기다리지 않아도 된다.\n작업: ${ID}\n기기: mac\n워크트리: r1::/p/fix (새로 만듦)\n세션: krill-${REQUEST}\n`,
  )
})

test('맡기기: 장소를 정하지 않으면 넣지 않고, 정한 워크트리는 그대로 보낸다', async () => {
  const plain = rig({ stdin: 'a', reply: { started: { ...started, task: { ...work, made: false } } } })
  expect(await run([...start, '--retry', OTHER], plain.io)).toBe(0)
  expect(plain.calls[0]!.body).toEqual({
    requestId: OTHER,
    title: '로그인 고치기',
    body: 'a',
    agent: 'codex',
    from: { here },
  })
  expect(plain.out()).toContain('워크트리: r1::/p/fix\n')
  const there = rig({ stdin: 'a', reply: { started } })
  expect(await run([...start, '--worktree', 'r1::/p/krill', '--host', 'mac'], there.io)).toBe(0)
  expect(there.calls[0]!.body).toMatchObject({ worktreeId: 'r1::/p/krill', host: 'mac' })
})

test('맡기기: 채팅으로 알릴 수 없으면 기다리는 명령을 알린다', async () => {
  const r = rig({ stdin: 'a', reply: { started: { ...started, tell: 'wait' } } })
  expect(await run(start, r.io)).toBe(0)
  expect(r.out()).toContain(`맡김: 이 채팅으로는 알릴 수 없다. pitter task wait ${ID} 로 기다린다.\n`)
})

test.each([
  [{ left: 2 }, '! 커밋하지 않은 변경 2개는 새 워크트리에 없다.\n'],
  [{ left: null }, '! 커밋하지 않은 변경이 있는지 확인하지 못했다.\n'],
  [
    { setupSkipped: true },
    '! 준비 스크립트를 실행하지 않았다. 저장소 설정에서 껐거나 orca에서 승인이 필요할 수 있다.\n',
  ],
  [{ baseChanged: true }, '! 요청한 기준 대신 다른 기준에서 갈라졌다. 브랜치를 확인한다.\n'],
])('맡기기: 새 워크트리에서 알아야 할 것 %j', async (extra, text) => {
  const r = rig({ stdin: 'a', reply: { started: { ...started, ...extra } } })
  expect(await run([...start, '--new', 'fix'], r.io)).toBe(0)
  expect(r.out().endsWith(`세션: krill-${REQUEST}\n${text}`)).toBe(true)
})

test.each([
  ['--new와 --worktree', [...start, '--new', 'a', '--worktree', 'w']],
  ['--new 없는 --from', [...start, '--from', 'w']],
  ['--new 없는 --base', [...start, '--base', 'main']],
  ['장소 없는 --host', [...start, '--host', 'mini']],
  ['--from 없는 --new --host', [...start, '--new', 'a', '--host', 'mini']],
  ['빈 --new', [...start, '--new', '']],
  ['빈 --model', [...start, '--model', ' ']],
  ['제목 없음', ['task', 'start', '--agent', 'codex', ...body]],
  ['에이전트 없음', ['task', 'start', '--title', 'a', ...body]],
  ['본문 없음', ['task', 'start', '--agent', 'codex', '--title', 'a']],
  ['모르는 명령', ['task', 'pause', ID]],
  ['모델 없는 --effort', [...start, '--effort', 'high']],
  ['작업 ID가 아닌 멈춤', ['task', 'stop', 'KRL-1']],
  ['빈 --agent로 다시 맡기기', ['task', 'retry', ID, '--agent', ' ']],
  ['작업 ID가 아님', ['task', 'show', 'KRL-1']],
  ['긴 대기', [...wait, '--timeout', '601']],
])('사용법 오류: %s', async (_name, argv) => {
  const r = rig({ stdin: 'a' })
  expect(await run(argv, r.io)).toBe(2)
  expect(r.err()).not.toContain('모르는 명령: task')
  expect(r.calls).toEqual([])
})

test('목록: 내 것만 또는 모두, 상태와 전하지 못한 소식', async () => {
  const tasks: CliTask[] = [
    { ...work, now: 'attention' },
    { ...work, now: 'unknown', title: '둘\u001b[31m째\n줄' },
    { ...work, state: 'question', news: { state: 'question', answer: null, cut: false, held: true } },
  ]
  const r = rig({ me: 'me 1', reply: { tasks } })
  expect(await run(['task', 'list'], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'GET', url: `${BASE}/tasks?me=me+1` }])
  const [a, b, c] = r.out().split('\n')
  expect(a).toBe(`${ID}  사람을 기다림  mac  로그인 고치기`)
  expect(b).toContain(`${ID}  확인 못 함  mac  둘`)
  expect(b).not.toContain('\u001b')
  expect(c).toBe(`${ID}  질문  mac  로그인 고치기  (아직 채팅에 알리지 못했다)`)
  const all = rig({ reply: { tasks: [] } })
  expect(await run(['task', 'list', '--all'], all.io)).toBe(0)
  expect(all.calls[0]!.url).toBe(`${BASE}/tasks?all=1`)
  expect(all.out()).toBe('맡긴 일이 없다.\n')
})

test.each([
  ['starting', '시작하는 중'],
  ['working', '하는 중'],
  ['done', '끝냄'],
  ['not_done', '못 끝냄'],
  ['question', '질문'],
  ['stopped', '표시 없이 멈춤'],
  ['failed', '차례 실패'],
  ['closed', '세션 닫힘'],
  ['dropped', '그만 기다림'],
] as const)('상태 %s는 %s', async (state, text) => {
  const r = rig({ reply: { tasks: [{ ...work, state }] } })
  await run(['task', 'list'], r.io)
  expect(r.out()).toContain(`  ${text}  mac`)
})

test('보기: 일과 마지막 소식, 답의 제어 문자는 지운다', async () => {
  const news = { state: 'done' as const, answer: '고쳤다.\n\u001b[2J끝', cut: true, held: true }
  const r = rig({ reply: { task: { ...done, news } } })
  expect(await run(['task', 'show', ID], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'GET', url: `${BASE}/tasks/${ID}` }])
  expect(r.out()).toContain(
    `제목: 로그인 고치기\n작업: ${ID}\n상태: 끝냄\n기기: mac\n워크트리: r1::/p/fix (새로 만듦)\n에이전트: codex\n세션: krill-${REQUEST}\n\n마지막 소식: 끝냄(아직 채팅에 알리지 못했다)\n  고쳤다.\n  `,
  )
  expect(r.out()).not.toContain('\u001b')
  expect(r.out()).toContain(`! 답이 길어 앞부분만 실었다. pitter session read krill-${REQUEST} 로 나머지를 읽는다.\n`)
})

test.each([
  ['done', 0],
  ['not_done', 1],
  ['question', 1],
  ['stopped', 1],
  ['failed', 1],
  ['closed', 1],
  ['dropped', 1],
] as const)('대기: %s이면 종료 코드 %i', async (state, code) => {
  const reply = { task: { ...done, state, news: { ...done.news!, state } }, timedOut: false }
  const r = rig({ reply, me: 'me-1' })
  expect(await run(wait, r.io)).toBe(code)
  expect(r.calls).toMatchObject([
    { method: 'POST', url: `${BASE}/tasks/${ID}/wait`, body: { me: 'me-1', timeoutMs: 50_000 } },
  ])
  expect(r.out()).toContain('고쳤다.')
  const asJson = rig({ reply })
  expect(await run([...wait, '--json'], asJson.io)).toBe(code)
  expect(JSON.parse(asJson.out())).toEqual(reply)
})

/** 물을 때마다 시계가 ms만큼 간다. */
function slow(results: [object, number][]) {
  let now = 1_000
  return rig({
    now: () => now,
    replies: results.map(([r, ms]) => () => {
      now += ms
      return r
    }),
  })
}

test('긴 대기는 50초씩 나눠 묻는다', async () => {
  const late = { task: work, timedOut: true }
  const r = slow([
    [late, 50_000],
    [late, 50_000],
    [{ task: done, timedOut: false }, 3_000],
  ])
  expect(await run([...wait, '--timeout', '120'], r.io)).toBe(0)
  expect(r.calls.map((c) => (c.body as { timeoutMs: number }).timeoutMs)).toEqual([50_000, 50_000, 20_000])
})

test.each([
  ['ok', '시간 초과: 하는 중. 다시 맡기지 말고 같은 명령으로 다시 기다린다.\n'],
  ['attention', '시간 초과: 사람을 기다림. 맡은 쪽이 승인이나 답을 기다린다. 사용자에게 알린다.\n'],
  ['unknown', '시간 초과: 확인 못 함. 다시 맡기지 말고 같은 명령으로 다시 기다린다.\n'],
] as const)('대기 시간이 지나면 %s 상태를 알린다', async (now, text) => {
  const late = { task: { ...work, now }, timedOut: true }
  const r = slow([
    [late, 50_000],
    [late, 9_500],
  ])
  expect(await run(wait, r.io)).toBe(1)
  expect(r.calls).toHaveLength(2)
  expect(r.out()).toBe(text)
})

test('이어서 맡기기와 그만 기다리기', async () => {
  const r = rig({ stdin: '답', me: 'me-1', reply: { task: work } })
  expect(await run(send, r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/tasks/${ID}/messages` }])
  expect(r.calls[0]!.body).toEqual({ requestId: REQUEST, body: '답', from: { me: 'me-1', here } })
  expect(r.out()).toBe(`이어서 맡김: 로그인 고치기\n작업: ${ID}\n상태: 하는 중\n`)
  const d = rig({ me: 'me-1', reply: { task: { ...work, state: 'dropped' } } })
  expect(await run(['task', 'drop', ID], d.io)).toBe(0)
  expect(d.calls).toMatchObject([{ method: 'POST', url: `${BASE}/tasks/${ID}/drop`, body: { me: 'me-1' } }])
  expect(d.out()).toBe(
    `그만 기다림: 로그인 고치기\n작업: ${ID}\n에이전트와 워크트리는 그대로 있다(세션 krill-${REQUEST}).\n`,
  )
})

test('처리됐는지 모르면 같은 요청 ID로 다시 부르게 한다', async () => {
  const timeout = Object.assign(new Error('x'), { name: 'TimeoutError' })
  for (const argv of [start, send])
    for (const r of [
      rig({ stdin: 'a', fail: timeout }),
      rig({ stdin: 'a', status: 504, reply: { code: 'outcome_unknown', message: 'mini: 처리됐는지 알 수 없다.' } }),
    ]) {
      expect(await run(argv, r.io)).toBe(1)
      expect(r.err()).toContain(`--retry ${REQUEST}`)
    }
})

test('맡기기를 다시 불러 서버가 답하면 그 안내만 보인다', async () => {
  const message = '워크트리를 만들었는지 알 수 없고 orca에 기록이 없다. --retry 없이 새 요청으로 맡긴다.'
  const r = rig({ stdin: 'a', status: 404, reply: { code: 'not_found', message } })
  expect(await run([...start, '--new', 'a', '--retry', OTHER], r.io)).toBe(1)
  expect(r.err()).toBe(`${message}\n`)
})

test('다시 부른 요청이 서버에 닿지 않으면 처음 결과를 아직 모른다고 알린다', async () => {
  for (const argv of [start, send]) {
    const r = rig({ stdin: 'a', fail: netError('ECONNREFUSED') })
    expect(await run([...argv, '--retry', OTHER], r.io)).toBe(1)
    expect(r.err()).toContain('아직 모른다')
    expect(r.err()).toContain(`--retry ${OTHER}`)
  }
})

test('시작하지 못하고 남은 일은 잇는 방법을 알린다', async () => {
  const stuck: CliTask = { ...work, state: 'starting' }
  const how = `처음과 같은 task start 명령에 --retry ${REQUEST} 를 붙여 다시 실행한다.`
  const list = rig({ reply: { tasks: [stuck, work] } })
  await run(['task', 'list'], list.io)
  expect(list.out().split(how)).toHaveLength(2)
  const show = rig({ reply: { task: stuck } })
  await run(['task', 'show', ID], show.io)
  expect(show.out()).toContain(how)
  const late = { task: stuck, timedOut: true }
  const waited = slow([
    [late, 50_000],
    [late, 9_500],
  ])
  expect(await run(wait, waited.io)).toBe(1)
  expect(waited.out()).toContain(how)
  expect(waited.out()).not.toContain('다시 기다린다')
})

test('맡기기: 강도를 모델과 함께 보낸다', async () => {
  const r = rig({ stdin: 'a', reply: { started } })
  expect(await run([...start, '--model', 'm1', '--effort', 'high'], r.io)).toBe(0)
  expect(r.calls[0]!.body).toMatchObject({ model: 'm1', effort: 'high' })
})

const halted: CliTask = { ...work, state: 'halted' }

test('멈춤: 확인했을 때만 0이고, 이어 가는 방법을 알린다', async () => {
  const r = rig({ me: 'me-1', reply: { task: halted, outcome: 'halted', queued: false } })
  expect(await run(['task', 'stop', ID], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/tasks/${ID}/stop`, body: { me: 'me-1' } }])
  expect(r.out()).toBe(
    `멈춤: ${work.title}\n작업: ${ID}\n상태: 멈춤\n` +
      `채팅과 워크트리는 그대로 있다(세션 krill-${REQUEST}). pitter task send 로 이어 가거나 pitter task retry 로 다시 맡긴다.\n`,
  )
  const late = rig({ reply: { task: work, outcome: 'unconfirmed', queued: false } })
  expect(await run(['task', 'stop', ID], late.io)).toBe(1)
  expect(late.out()).toContain('정지를 보냈지만 멈춘 것을 확인하지 못했다')
  expect(late.out()).toContain(`pitter session read krill-${REQUEST}`)
})

test('멈춤: 대기로 남은 글과 이미 끝난 차례를 알린다', async () => {
  const queued = rig({ reply: { task: halted, outcome: 'halted', queued: true } })
  expect(await run(['task', 'stop', ID], queued.io)).toBe(0)
  expect(queued.out()).toContain('! 마지막으로 보낸 글이 대기로 남았다. 다음에 글을 보내면 그 글도 실행된다.\n')
  const settled = rig({ reply: { task: done, outcome: 'settled', queued: false } })
  expect(await run(['task', 'stop', ID], settled.io)).toBe(0)
  expect(settled.out()).toBe(`멈추기 전에 차례가 끝났다: ${done.title}\n작업: ${ID}\n상태: 끝냄\n`)
  const json = rig({ reply: { task: halted, outcome: 'halted', queued: false } })
  expect(await run(['task', 'stop', ID, '--json'], json.io)).toBe(0)
  expect(JSON.parse(json.out())).toMatchObject({ outcome: 'halted', task: { state: 'halted' } })
})

test('닫기: 워크트리와 기록이 남는다고 알리고, 보기에 닫음을 보인다', async () => {
  const closed: CliTask = { ...done, chatClosed: true, effort: 'high', retryOf: 'tk_a', retriedBy: 'tk_b' }
  const r = rig({ me: 'me-1', reply: { task: closed } })
  expect(await run(['task', 'close', ID], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/tasks/${ID}/close`, body: { me: 'me-1' } }])
  expect(r.out()).toBe(
    `채팅 닫음: ${done.title}\n작업: ${ID}\n워크트리와 대화 기록은 그대로 있다(${done.worktreeId}).\n`,
  )
  const show = rig({ reply: { task: closed } })
  await run(['task', 'show', ID], show.io)
  expect(show.out()).toContain(`세션: krill-${REQUEST} (채팅 닫음)\n`)
  expect(show.out()).toContain('강도: high\n')
  expect(show.out()).toContain('앞 작업: tk_a\n')
  expect(show.out()).toContain('다시 맡긴 작업: tk_b\n')
})

test('다시 맡기기: 준 것만 보내고, 결과를 모르면 같은 요청을 잇게 한다', async () => {
  const r = rig({ me: 'me-1', reply: { started } })
  expect(await run(['task', 'retry', ID], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: `${BASE}/tasks/${ID}/retry` }])
  expect(r.calls[0]!.body).toEqual({ requestId: REQUEST, from: { me: 'me-1', here } })
  expect(r.out()).toContain('다시 맡김: 끝나면 이 채팅으로 알린다.')
  expect(r.out()).toContain(`앞 작업: ${ID}\n`)

  const full = rig({ stdin: '새 본문', reply: { started } })
  const argv = ['task', 'retry', ID, '--agent', 'claude', '--model', 'm2', '--effort', 'low', ...body, '--retry', OTHER]
  expect(await run(argv, full.io)).toBe(0)
  expect(full.calls[0]!.body).toEqual({
    requestId: OTHER,
    body: '새 본문',
    agent: 'claude',
    model: 'm2',
    effort: 'low',
    from: { here },
  })

  const lost = rig({ status: 504, reply: { code: 'outcome_unknown', message: 'mac: 처리됐는지 알 수 없다.' } })
  expect(await run(['task', 'retry', ID], lost.io)).toBe(1)
  expect(lost.err()).toContain(`--retry ${REQUEST}`)
})

test('새 상태의 이름', async () => {
  const r = rig({ reply: { tasks: [halted, { ...work, state: 'retried' }] } })
  await run(['task', 'list', '--all'], r.io)
  expect(r.out()).toContain('멈춤')
  expect(r.out()).toContain('다시 맡김')
})
