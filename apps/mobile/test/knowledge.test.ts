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
  name: 'Library',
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
/** Joins only the highlighted characters. */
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

test('reports why a question cannot be asked, starting with what to resolve first', () => {
  expect(whyNot(true, topic, [source('a')])).toBeUndefined()
  expect(whyNot(false, topic, [source('a')])).toBe('knowledge.error.unavailable')
  expect(whyNot(true, { ...topic, ai: false }, [])).toBe('knowledge.ask.aiOff')
  expect(whyNot(true, topic, undefined)).toBe('common.loading')
  expect(whyNot(true, topic, [])).toBe('knowledge.ask.noSources')
  expect(whyNot(true, topic, [source('a', { status: 'reading' })])).toBe('knowledge.ask.reading')
  expect(whyNot(true, topic, [source('a', { status: 'unreadable' })])).toBe('knowledge.ask.unreadable')
  expect(whyNot(true, topic, [source('a', { ai: false })])).toBe('knowledge.ask.allOff')
})

test('shows the last conversation when none is chosen, and an empty one for new', () => {
  const all = [answer('a'), answer('b'), answer('b2', 'b')]
  expect(threadOf(all, undefined)).toMatchObject({ id: 'b', shown: [{ id: 'b' }, { id: 'b2' }] })
  expect(threadOf(all, undefined).heads.map((a) => a.id)).toEqual(['b', 'a'])
  expect(threadOf(all, 'new').shown).toEqual([])
  expect(threadOf([], undefined).id).toBe('new')
})

test('the same spot gets the same number, and a phrase not in the original gets none', () => {
  const cites = citesOf([
    {
      text: 'One',
      checked: true,
      quotes: [
        { text: 'x', spot: spot(0) },
        { text: 'x', spot: spot(0) },
      ],
    },
    { text: 'Two', checked: false, quotes: [{ text: 'y', spot: spot(9) }, { text: 'made-up phrase' }] },
    { text: 'Three', checked: true, quotes: [{ text: 'x', spot: spot(0) }] },
  ])
  expect(cites.map((c) => c.map((x) => x.n))).toEqual([[1], [2], [1]])
})

test('a source not in the list is an earlier version or deleted, and one out of reach does not count as deleted', async () => {
  const gone = () => Promise.reject(new RequestFailed('refused', 'missing', 'not_found', 404))
  expect(await findSource(gone, [source('a')], 'a')).toMatchObject({ state: 'current' })
  expect(await findSource(async (id) => source(id), [], 'b')).toMatchObject({ state: 'old', source: { id: 'b' } })
  expect(titleOf(t, await findSource(gone, [], 'c'))).toBe('지운 자료')
  await expect(findSource(() => Promise.reject(new RequestFailed('unreachable')), [], 'd')).rejects.toThrow()
})

test('turns errors into wording that fits the action', () => {
  const says = (e: RequestFailed) => knowledgeProblem(t, e, 'knowledge.topic.sameName')
  expect(says(new RequestFailed('unreachable'))).toContain('닿지 못했어요')
  expect(says(new RequestFailed('unreachable', undefined, undefined, 404))).toContain('업데이트')
  expect(says(new RequestFailed('refused', '', 'conflict', 409))).toContain('같은 이름')
  expect(says(new RequestFailed('refused', '', 'locked', 403))).toContain('잠금')
  expect(says(new RequestFailed('refused', 'The position is not a number.', 'bad_request', 400))).toBe(
    'The position is not a number.',
  )
  expect(() => knowledgeProblem(t, new TypeError('bug'))).toThrow('bug')
})

test('puts a spot in the address and reads it back, and treats an invalid value as no spot', () => {
  expect(readSpot(spotParams({ start: 10, end: 20, page: 3 }, true))).toEqual({ start: 10, end: 20, page: 3 })
  expect(spotParams({ start: 1, end: 2 }, false).quoted).toBeUndefined()
  for (const bad of [{}, { start: '5' }, { start: '5', end: '5' }, { start: '-1', end: '5' }, { start: 'x', end: '5' }])
    expect(readSpot(bad)).toBeUndefined()
})

test('knows which files cannot be added before uploading', () => {
  expect(refusedFile({ uri: '', name: 'text.PDF', size: 10 })).toBeUndefined()
  expect(refusedFile({ uri: '', name: 'unknown size.md' })).toBeUndefined()
  expect(refusedFile({ uri: '', name: 'image.png', size: 10 })).toBe('knowledge.add.badType')
  expect(refusedFile({ uri: '', name: 'empty.txt', size: 0 })).toBe('knowledge.add.emptyFile')
  expect(refusedFile({ uri: '', name: 'large.csv', size: KNOWLEDGE_FILE_MAX + 1 })).toBe('knowledge.reason.too_big')
})

test('adds files one by one and keeps only the ones that could not be added', async () => {
  const adder = new FileAdder()
  const seen: string[] = []
  adder.subscribe(() => seen.push(adder.state.now ? `${adder.state.now.at}/${adder.state.now.total}` : '-'))
  const one = vi.fn(async (f: { name: string }) => (f.name === 'b' ? 'already there' : undefined))
  const files = ['a', 'b', 'c'].map((name) => ({ uri: name, name }))
  const work = adder.add('topic0001', files, one)
  // Files chosen while uploading are not accepted.
  await adder.add('topic0001', files, one)
  await work
  expect(one).toHaveBeenCalledTimes(3)
  expect([...new Set(seen)]).toEqual(['-', '1/3', '2/3', '3/3'])
  expect(adder.state).toEqual({ notes: [{ topicId: 'topic0001', name: 'b', why: 'already there' }] })
  adder.clear()
  expect(adder.state.notes).toEqual([])
})

test('fixes characters not allowed in download names, and long titles', () => {
  expect(downloadName({ title: 'guide.md', original: 'original.md' })).toBe('guide.md')
  expect(downloadName({ title: 'https://a.b/c?d', original: 'original.html' })).toBe('https_a.b_c_d.html')
  expect(downloadName({ title: '가'.repeat(200), original: 'original.pdf' })).toBe(`${'가'.repeat(60)}.pdf`)
})

test('sends the unlock token only for deleting, sending to AI and renaming', async () => {
  const calls: { url: string; method: string; unlock: string | null }[] = []
  const doFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method!, unlock: new Headers(init.headers).get('x-pitter-unlock') })
    return Response.json({ ok: true, topic, source: source('a'), topics: [], answer: answer('q') })
  }) as unknown as Fetch
  const api = knowledge(doFetch, { origin: 'https://mac', token: 'secret', deviceName: 'phone' })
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

test('treats a reply that is not in the agreed shape as a refusal', async () => {
  const api = knowledge((async () => Response.json({ other: 1 })) as unknown as Fetch, {
    origin: 'https://mac',
    token: 'x',
    deviceName: 'phone',
  })
  await expect(api.snapshot()).rejects.toMatchObject({ reason: 'refused' })
})

test('splits Markdown into paragraphs and highlights only the quoted characters', () => {
  const text = '# Guide\n\nFirst paragraph.\n\n1. One\n2. You can borrow **five books** at a time.\n3. Three\n\nEnd.'
  const quote = 'borrow **five books** at'
  const start = 100 + text.indexOf(quote)
  const all = paragraphsOf([{ start: 100, text }], false, { start, end: start + quote.length })
  // A list is one row per item, so it can start from an item in the middle.
  expect(all).toHaveLength(6)
  expect(all.map(markedText).filter(Boolean)).toEqual(['borrow five books at'])
  const at = firstShown(all, { start, end: start + quote.length })
  expect(all[at]).toMatchObject({ marked: true, body: { node: { type: 'list', start: 2 } } })
  expect(new Set(all.map((p) => p.start)).size).toBe(all.length)
})

test('highlights code whole without splitting it', () => {
  const text = 'Text\n\n```sh\ndeploy push\n```\n'
  const start = text.indexOf('push')
  const all = paragraphsOf([{ start: 0, text }], false, { start, end: start + 4 })
  expect(all.map((p) => p.marked)).toEqual([false, true])
})

test('splits a long table with a repeated header, and does not highlight the repeated header', () => {
  const rows = Array.from({ length: 30 }, (_, i) => `| a${i} | b${i} |`)
  const text = ['| Name | Value |', '| --- | --- |', ...rows].join('\n')
  const start = text.indexOf('a20')
  const all = paragraphsOf([{ start: 0, text }], false, { start, end: start + 3 })
  expect(all.map((p) => (p.body as { node: Table }).node.children.length)).toEqual([13, 13, 7])
  expect(all.map((p) => p.marked)).toEqual([false, true, false])
  const head = paragraphsOf([{ start: 0, text }], false, { start: 2, end: 4 })
  expect(head.map((p) => p.marked)).toEqual([true, false, false])
})

test('shows PDF text as written, and puts the page number only on the paragraph where it changes', () => {
  const text = '<!-- 쪽 1 -->\n# Not a heading\n\n*stars*\n\n<!-- 쪽 2 -->\nP2 text\n'
  const start = text.indexOf('P2')
  const all = paragraphsOf([{ start: 0, text }], true, { start, end: start + 2 })
  expect(all.map((p) => [p.n, p.body.kind === 'plain' && p.body.text])).toEqual([
    [1, '# Not a heading'],
    [undefined, '*stars*'],
    [2, 'P2 text'],
  ])
  expect(all.map(markedText)).toEqual(['', '', 'P2'])
  expect(text.slice(all[2]!.start, all[2]!.end)).toBe('P2 text')
})

test('also splits long text without paragraphs, and joining the pieces gives the original', () => {
  const text = 'abcde😀'.repeat(1000)
  const spotted = { start: 3000, end: 3010 }
  const all = paragraphsOf([{ start: 0, text }], true, spotted)
  expect(all.length).toBeGreaterThan(3)
  expect(all.map((p) => p.body.kind === 'plain' && p.body.text).join('')).toBe(text)
  expect(all.map(markedText).join('')).toBe(text.slice(3000, 3010))
})

test('if nothing can be highlighted, shows from the paragraph closest to the spot', () => {
  const text = 'One\n\n[two]: https://example.com\n\nThree'
  const start = text.indexOf('https')
  const all = paragraphsOf([{ start: 0, text }], false, { start, end: start + 5 })
  expect(firstShown(all, { start, end: start + 5 })).toBe(1)
  expect(firstShown(all, undefined)).toBe(0)
})
