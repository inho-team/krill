import {
  KNOWLEDGE_FILE_MAX,
  type KnowledgeAnswer,
  type KnowledgeSource,
  type KnowledgeSpot,
  type KnowledgeTopicView,
} from '@pitter/protocol'
import type { Node, Parent, Table } from 'mdast'
import { expect, test, vi } from 'vitest'
import { RequestFailed, type Fetch } from '../src/connection/api'
import { knowledge } from '../src/connection/knowledge'
import { translator } from '../src/i18n/text'
import {
  citesOf,
  downloadName,
  FileAdder,
  findSource,
  knowledgeProblem,
  readSpot,
  refusedFile,
  spotParams,
  threadOf,
  titleOf,
  whyNot,
} from '../src/state/knowledge'
import { firstShown, isMarked, paragraphsOf, type Paragraph } from '../src/state/source-text'

const t = translator('ko')
const topic: KnowledgeTopicView = {
  id: 'topic0001',
  name: '도서관',
  kind: 'study',
  ai: true,
  createdAt: 0,
  sources: 1,
  reading: 0,
  running: 0,
}
const source = (id: string, more: Partial<KnowledgeSource> = {}): KnowledgeSource => ({
  id,
  topicId: topic.id,
  kind: 'text',
  title: id,
  addedAt: 0,
  ai: true,
  status: 'ready',
  ...more,
})
const answer = (id: string, threadId = id): KnowledgeAnswer => ({
  id,
  topicId: topic.id,
  threadId,
  question: id,
  status: 'done',
  sentences: [],
  notFound: false,
  sent: [],
  createdAt: 0,
})
const spot = (start: number, sourceId = 'source001'): KnowledgeSpot => ({ sourceId, start, end: start + 5 })
/** 칠한 글자만 이어 붙인다. */
const markedText = (p: Paragraph): string => {
  if (p.body.kind === 'plain') return p.body.text.slice(p.body.mark?.start ?? 0, p.body.mark?.end ?? 0)
  const read = (n: Node): string =>
    isMarked(n)
      ? (n as Node & { value: string }).value
      : 'children' in n
        ? (n as Parent).children.map(read).join('')
        : ''
  return read(p.body.node)
}

test('물을 수 없는 까닭을 가장 먼저 풀 것부터 알린다', () => {
  expect(whyNot(true, topic, [source('a')])).toBeUndefined()
  expect(whyNot(false, topic, [source('a')])).toBe('knowledge.error.unavailable')
  expect(whyNot(true, { ...topic, ai: false }, [])).toBe('knowledge.ask.aiOff')
  expect(whyNot(true, topic, undefined)).toBe('common.loading')
  expect(whyNot(true, topic, [])).toBe('knowledge.ask.noSources')
  expect(whyNot(true, topic, [source('a', { status: 'reading' })])).toBe('knowledge.ask.reading')
  expect(whyNot(true, topic, [source('a', { status: 'unreadable' })])).toBe('knowledge.ask.unreadable')
  expect(whyNot(true, topic, [source('a', { ai: false })])).toBe('knowledge.ask.allOff')
})

test('고르지 않으면 마지막 대화를, new면 빈 대화를 보인다', () => {
  const all = [answer('a'), answer('b'), answer('b2', 'b')]
  expect(threadOf(all, undefined)).toMatchObject({ id: 'b', shown: [{ id: 'b' }, { id: 'b2' }] })
  expect(threadOf(all, undefined).heads.map((a) => a.id)).toEqual(['b', 'a'])
  expect(threadOf(all, 'new').shown).toEqual([])
  expect(threadOf([], undefined).id).toBe('new')
})

test('같은 자리는 같은 번호이고, 원문에 없는 구절에는 번호가 없다', () => {
  const cites = citesOf([
    {
      text: '하나',
      checked: true,
      quotes: [
        { text: 'x', spot: spot(0) },
        { text: 'x', spot: spot(0) },
      ],
    },
    { text: '둘', checked: false, quotes: [{ text: 'y', spot: spot(9) }, { text: '지어낸 구절' }] },
    { text: '셋', checked: true, quotes: [{ text: 'x', spot: spot(0) }] },
  ])
  expect(cites.map((c) => c.map((x) => x.n))).toEqual([[1], [2], [1]])
})

test('목록에 없는 자료는 앞 판이거나 지운 것이다. 닿지 못한 것을 지운 것으로 보지 않는다', async () => {
  const gone = () => Promise.reject(new RequestFailed('refused', '없다', 'not_found', 404))
  expect(await findSource(gone, [source('a')], 'a')).toMatchObject({ state: 'current' })
  expect(await findSource(async (id) => source(id), [], 'b')).toMatchObject({ state: 'old', source: { id: 'b' } })
  expect(titleOf(t, await findSource(gone, [], 'c'))).toBe('지운 자료')
  await expect(findSource(() => Promise.reject(new RequestFailed('unreachable')), [], 'd')).rejects.toThrow()
})

test('오류를 하는 일에 맞는 말로 바꾼다', () => {
  const says = (e: RequestFailed) => knowledgeProblem(t, e, 'knowledge.topic.sameName')
  expect(says(new RequestFailed('unreachable'))).toContain('닿지 못했어요')
  expect(says(new RequestFailed('unreachable', undefined, undefined, 404))).toContain('업데이트')
  expect(says(new RequestFailed('refused', '', 'conflict', 409))).toContain('같은 이름')
  expect(says(new RequestFailed('refused', '', 'locked', 403))).toContain('잠금')
  expect(says(new RequestFailed('refused', '자리가 숫자가 아니다.', 'bad_request', 400))).toBe('자리가 숫자가 아니다.')
  expect(() => knowledgeProblem(t, new TypeError('버그'))).toThrow('버그')
})

test('원문 자리를 주소에 싣고 다시 읽는다. 어긋난 값은 자리가 없는 것으로 본다', () => {
  expect(readSpot(spotParams({ start: 10, end: 20, page: 3 }, true))).toEqual({ start: 10, end: 20, page: 3 })
  expect(spotParams({ start: 1, end: 2 }, false).quoted).toBeUndefined()
  for (const bad of [{}, { start: '5' }, { start: '5', end: '5' }, { start: '-1', end: '5' }, { start: 'x', end: '5' }])
    expect(readSpot(bad)).toBeUndefined()
})

test('넣을 수 없는 파일을 올리기 전에 안다', () => {
  expect(refusedFile({ uri: '', name: '글.PDF', size: 10 })).toBeUndefined()
  expect(refusedFile({ uri: '', name: '크기를 모름.md' })).toBeUndefined()
  expect(refusedFile({ uri: '', name: '그림.png', size: 10 })).toBe('knowledge.add.badType')
  expect(refusedFile({ uri: '', name: '빈 글.txt', size: 0 })).toBe('knowledge.add.emptyFile')
  expect(refusedFile({ uri: '', name: '큰 글.csv', size: KNOWLEDGE_FILE_MAX + 1 })).toBe('knowledge.reason.too_big')
})

test('파일을 하나씩 넣고 넣지 못한 것만 남긴다', async () => {
  const adder = new FileAdder()
  const seen: string[] = []
  adder.subscribe(() => seen.push(adder.state.now ? `${adder.state.now.at}/${adder.state.now.total}` : '-'))
  const one = vi.fn(async (f: { name: string }) => (f.name === 'b' ? '이미 있어요' : undefined))
  const files = ['a', 'b', 'c'].map((name) => ({ uri: name, name }))
  const work = adder.add('topic0001', files, one)
  // 올리는 동안 또 고른 것은 받지 않는다.
  await adder.add('topic0001', files, one)
  await work
  expect(one).toHaveBeenCalledTimes(3)
  expect([...new Set(seen)]).toEqual(['-', '1/3', '2/3', '3/3'])
  expect(adder.state).toEqual({ notes: [{ topicId: 'topic0001', name: 'b', why: '이미 있어요' }] })
  adder.clear()
  expect(adder.state.notes).toEqual([])
})

test('내려받을 이름에서 쓸 수 없는 글자와 긴 제목을 고친다', () => {
  expect(downloadName({ title: '안내.md', original: 'original.md' })).toBe('안내.md')
  expect(downloadName({ title: 'https://a.b/c?d', original: 'original.html' })).toBe('https_a.b_c_d.html')
  expect(downloadName({ title: '가'.repeat(200), original: 'original.pdf' })).toBe(`${'가'.repeat(60)}.pdf`)
})

test('지우기와 AI 전송, 이름 바꾸기에만 잠금을 푼 표를 보낸다', async () => {
  const calls: { url: string; method: string; unlock: string | null }[] = []
  const doFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method!, unlock: new Headers(init.headers).get('x-pitter-unlock') })
    return Response.json({ ok: true, topic, source: source('a'), topics: [], answer: answer('q') })
  }) as unknown as Fetch
  const api = knowledge(doFetch, { origin: 'https://mac', token: 'secret', deviceName: '폰' })
  await api.snapshot()
  await api.add('t', { kind: 'web', url: 'https://example.com' })
  await api.ask({ topicId: 't', question: '?' })
  expect(calls.every((c) => !c.unlock && !c.url.includes('secret'))).toBe(true)
  calls.length = 0
  await api.updateTopic('pass', 't/..', { ai: true })
  await api.setAi('pass', 't', 's', false)
  await api.remove('pass', 't', 's')
  await api.removeTopic('pass', 't')
  expect(calls.map((c) => [c.method, c.unlock])).toEqual([
    ['PATCH', 'pass'],
    ['PATCH', 'pass'],
    ['DELETE', 'pass'],
    ['DELETE', 'pass'],
  ])
  expect(calls[0]!.url).toBe('https://mac/api/v1/knowledge/topics/t%2F..')
})

test('약속한 모양이 아닌 답은 거절로 본다', async () => {
  const api = knowledge((async () => Response.json({ other: 1 })) as unknown as Fetch, {
    origin: 'https://mac',
    token: 'x',
    deviceName: '폰',
  })
  await expect(api.snapshot()).rejects.toMatchObject({ reason: 'refused' })
})

test('마크다운 원문을 문단으로 나누고 인용한 글자만 칠한다', () => {
  const text = '# 안내\n\n앞 문단.\n\n1. 하나\n2. 책은 **다섯 권**까지 빌린다.\n3. 셋\n\n끝.'
  const quote = '책은 **다섯 권**까지'
  const start = 100 + text.indexOf(quote)
  const all = paragraphsOf([{ start: 100, text }], false, { start, end: start + quote.length })
  // 목록은 항목마다 한 줄이라 가운데 항목부터 보일 수 있다.
  expect(all).toHaveLength(6)
  expect(all.map(markedText).filter(Boolean)).toEqual(['책은 다섯 권까지'])
  const at = firstShown(all, { start, end: start + quote.length })
  expect(all[at]).toMatchObject({ marked: true, body: { node: { type: 'list', start: 2 } } })
  expect(new Set(all.map((p) => p.start)).size).toBe(all.length)
})

test('코드는 나누지 않고 통째로 칠한다', () => {
  const text = '글\n\n```sh\ndeploy push\n```\n'
  const start = text.indexOf('push')
  const all = paragraphsOf([{ start: 0, text }], false, { start, end: start + 4 })
  expect(all.map((p) => p.marked)).toEqual([false, true])
})

test('긴 표는 나누어 머리글을 되풀이하고, 되풀이한 머리글은 칠하지 않는다', () => {
  const rows = Array.from({ length: 30 }, (_, i) => `| 가${i} | 나${i} |`)
  const text = ['| 이름 | 값 |', '| --- | --- |', ...rows].join('\n')
  const start = text.indexOf('가20')
  const all = paragraphsOf([{ start: 0, text }], false, { start, end: start + 3 })
  expect(all.map((p) => (p.body as { node: Table }).node.children.length)).toEqual([13, 13, 7])
  expect(all.map((p) => p.marked)).toEqual([false, true, false])
  const head = paragraphsOf([{ start: 0, text }], false, { start: 2, end: 4 })
  expect(head.map((p) => p.marked)).toEqual([true, false, false])
})

test('PDF의 글은 적힌 그대로 보이고, 쪽 번호는 바뀌는 문단에만 붙인다', () => {
  const text = '<!-- 쪽 1 -->\n# 제목이 아니다\n\n*별표*\n\n<!-- 쪽 2 -->\n둘째 쪽의 글\n'
  const start = text.indexOf('둘째')
  const all = paragraphsOf([{ start: 0, text }], true, { start, end: start + 2 })
  expect(all.map((p) => [p.n, p.body.kind === 'plain' && p.body.text])).toEqual([
    [1, '# 제목이 아니다'],
    [undefined, '*별표*'],
    [2, '둘째 쪽의 글'],
  ])
  expect(all.map(markedText)).toEqual(['', '', '둘째'])
  expect(text.slice(all[2]!.start, all[2]!.end)).toBe('둘째 쪽의 글')
})

test('문단이 없는 긴 글도 나누고, 나눈 글을 이으면 원문과 같다', () => {
  const text = '가나다라마😀'.repeat(1000)
  const spotted = { start: 3000, end: 3010 }
  const all = paragraphsOf([{ start: 0, text }], true, spotted)
  expect(all.length).toBeGreaterThan(3)
  expect(all.map((p) => p.body.kind === 'plain' && p.body.text).join('')).toBe(text)
  expect(all.map(markedText).join('')).toBe(text.slice(3000, 3010))
})

test('칠하지 못하면 그 자리에 가장 가까운 문단부터 보인다', () => {
  const text = '하나\n\n[둘]: https://example.com\n\n셋'
  const start = text.indexOf('https')
  const all = paragraphsOf([{ start: 0, text }], false, { start, end: start + 5 })
  expect(firstShown(all, { start, end: start + 5 })).toBe(1)
  expect(firstShown(all, undefined)).toBe(0)
})
