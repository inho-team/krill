import type { KnowledgeAnswer, KnowledgeSnapshot, KnowledgeSource } from '@pitter/protocol'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Markdown } from '../src/agent/Markdown.js'
import { ApiFailure } from '../src/api/client.js'
import { I18nProvider } from '../src/i18n/index.js'
import { KnowledgePane } from '../src/knowledge/KnowledgePane.js'
import { markRange } from '../src/knowledge/mark-range.js'
import { fakeClient } from './fake-client.js'

beforeEach(() => {
  localStorage.clear()
  Element.prototype.scrollIntoView = () => {}
})
afterEach(cleanup)

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const TOPIC = 'topic00000000001'
const id = (n: number) => `source000000000${n}`
const source = (n: number, over: Partial<KnowledgeSource> = {}): KnowledgeSource => ({
  id: id(n),
  topicId: TOPIC,
  kind: 'text',
  title: `자료 ${n}`,
  addedAt: 1,
  ai: true,
  original: 'original.md',
  status: 'ready',
  ...over,
})
const answer = (over: Partial<KnowledgeAnswer> = {}): KnowledgeAnswer => ({
  id: 'answer0000000001',
  topicId: TOPIC,
  threadId: 'answer0000000001',
  question: '언제 배포해?',
  status: 'done',
  sentences: [],
  notFound: false,
  sent: [],
  createdAt: 1,
  ...over,
})

async function open(
  init: {
    topic?: Partial<KnowledgeSnapshot['topics'][number]>
    snapshot?: Partial<KnowledgeSnapshot>
    sources?: KnowledgeSource[]
    answers?: KnowledgeAnswer[]
    text?: string
  } = {},
) {
  const fake = fakeClient()
  const k = fake.client.knowledge
  const state = { sources: init.sources ?? [source(1)], answers: init.answers ?? [] }
  k.snapshot = async () => ({
    available: true,
    revision: 1,
    topics: [
      {
        id: TOPIC,
        name: '운영',
        kind: 'dev',
        ai: true,
        createdAt: 1,
        sources: 1,
        reading: 0,
        running: 0,
        ...init.topic,
      },
    ],
    broken: 0,
    ...init.snapshot,
  })
  k.sources = async () => state.sources
  k.answers = async () => state.answers
  k.source = async () => {
    throw new ApiFailure({ code: 'not_found', message: '없는 자료다.' })
  }
  const text = init.text ?? '금요일에는 배포하지 않는다.'
  k.text = async (_t, _s, start, end) => ({
    text: text.slice(start, end),
    start,
    end: Math.min(end, text.length),
    total: text.length,
  })
  const ask = vi.spyOn(k, 'ask').mockImplementation(async (q) => {
    const a = answer({
      id: 'answer0000000009',
      threadId: q.threadId ?? 'answer0000000009',
      question: q.question,
      status: 'running',
      createdAt: 9,
    })
    state.answers = [...state.answers, a]
    return a
  })
  render(
    <I18nProvider lang="ko">
      <KnowledgePane client={fake.client} />
    </I18nProvider>,
  )
  await flush()
  await flush()
  const changed = async () => {
    act(() => fake.emit({ v: 1, type: 'knowledge.changed', revision: 2, topics: [] }))
    await flush()
  }
  return {
    fake,
    k,
    state,
    ask,
    changed,
    field: () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: '묻기' }),
  }
}
const press = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await flush()
}
const type = async (el: HTMLElement, value: string, key?: string) => {
  fireEvent.change(el, { target: { value } })
  if (key) fireEvent.keyDown(el, { key })
  await flush()
}

test('확인된 문장과 확인 안 된 문장을 글로 구분하고, 지어낸 구절에는 원문을 여는 번호가 없다', async () => {
  await open({
    answers: [
      answer({
        sentences: [
          {
            text: '금요일에는 쉬어요.',
            quotes: [{ text: '금요일에는 배포하지 않는다.', spot: { sourceId: id(1), start: 0, end: 15, page: 3 } }],
            checked: true,
          },
          { text: '5분 걸려요.', quotes: [{ text: '지어낸 구절이다' }], checked: false },
          { text: '아마도요.', quotes: [], checked: false },
        ],
        missing: '담당자',
        sent: [id(1)],
      }),
    ],
  })
  const lines = [...document.querySelectorAll<HTMLElement>('.kn-sentence')]
  expect(lines.map((l) => within(l).queryAllByRole('button').length)).toEqual([1, 0, 0])
  expect(within(lines[0]!).queryByText('근거 확인 안 됨')).toBeNull()
  expect(within(lines[1]!).getByText('근거 확인 안 됨')).toBeTruthy()
  expect(lines[1]!.textContent).toContain('원문에서 찾지 못한 구절: “지어낸 구절이다”')
  expect(lines[2]!.textContent).toContain('인용한 구절이 없어요.')
  expect(screen.getByText(/문장 3개 가운데 1개는.*인용이 원문에 있는지만 확인했어요/)).toBeTruthy()
  expect(screen.getByText('담당자')).toBeTruthy()
  expect(screen.getByText('Claude로 보낸 자료 1개')).toBeTruthy()
})

test('번호를 누르면 원문의 그 자리를 칠하고, 이 탭에서 누른 Esc로 원문만 닫는다', async () => {
  const spot = { sourceId: id(1), start: 5, end: 19 }
  await open({
    text: '앞 글. 금요일에는 **배포**하지 않는다. 뒤 글.',
    answers: [answer({ sentences: [{ text: '쉬어요.', quotes: [{ text: '금요일에는', spot }], checked: true }] })],
  })
  await press('근거 1, 자료 1, 원문 열기')
  await flush()
  const pane = screen.getByRole('region', { name: '원문' })
  expect([...pane.querySelectorAll('mark')].map((m) => m.textContent).join('')).toBe('금요일에는 배포하지')
  expect(pane.contains(document.activeElement)).toBe(true)
  // 다른 탭이나 창에서 누른 Esc는 받지 않는다.
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(screen.getByRole('region', { name: '원문' })).toBeTruthy()
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  await flush()
  expect(screen.queryByRole('region', { name: '원문' })).toBeNull()
  expect(screen.getByRole('region', { name: '지식' })).toBeTruthy()
})

test('처음 물을 때만 보내는 내용을 알리고, 취소하면 보내지 않으며 쓴 글이 남는다', async () => {
  const { ask, field } = await open()
  await type(field(), '언제 배포해?', 'Enter')
  const sheet = screen.getByRole('dialog', { name: 'Claude로 보내는 내용' })
  expect(sheet.textContent).toContain('제목(50개까지)')
  expect(sheet.textContent).toContain('앞의 질문과 답')
  await press('취소')
  expect(ask).not.toHaveBeenCalled()
  expect(field().value).toBe('언제 배포해?')
  fireEvent.keyDown(field(), { key: 'Enter' })
  await press('확인하고 묻기')
  expect(ask).toHaveBeenCalledWith({ topicId: TOPIC, question: '언제 배포해?' })
  expect(field().value).toBe('')
  expect(localStorage.getItem('pitter.knowledge.told')).toBe('1')
  // 답하는 동안에는 이어서 묻지 못한다.
  await type(field(), '왜?', 'Enter')
  expect(ask).toHaveBeenCalledOnce()
})

test('이어서 물으면 같은 대화로, 새로 묻기를 누르면 새 대화로 보낸다', async () => {
  localStorage.setItem('pitter.knowledge.told', '1')
  const { ask, field } = await open({ answers: [answer({ notFound: true })] })
  expect(screen.getByText('자료에서 답을 찾지 못했어요')).toBeTruthy()
  await type(field(), '왜?', 'Enter')
  expect(ask).toHaveBeenLastCalledWith({ topicId: TOPIC, question: '왜?', threadId: 'answer0000000001' })
  await press('새로 묻기')
  await type(field(), '다른 것', 'Enter')
  expect(ask).toHaveBeenLastCalledWith({ topicId: TOPIC, question: '다른 것' })
})

test('보내지 못하면 쓴 글을 지우지 않고, 한글을 조합하는 Enter로는 보내지 않는다', async () => {
  localStorage.setItem('pitter.knowledge.told', '1')
  const { ask, field } = await open()
  fireEvent.change(field(), { target: { value: '배포' } })
  fireEvent.keyDown(field(), { key: 'Enter', isComposing: true })
  expect(ask).not.toHaveBeenCalled()
  ask.mockRejectedValueOnce(new ApiFailure({ code: 'conflict', message: 'x' }))
  fireEvent.keyDown(field(), { key: 'Enter' })
  await flush()
  expect(screen.getByRole('alert').textContent).toContain('앞의 질문에 답하고 있어요')
  expect(field().value).toBe('배포')
})

test('물을 수 없는 까닭을 알리고 보내지 않는다', async () => {
  localStorage.setItem('pitter.knowledge.told', '1')
  const cases: [Parameters<typeof open>[0], RegExp][] = [
    [{ topic: { ai: false, kind: 'work' } }, /AI에 보내지 않는 주제라/],
    [{ sources: [] }, /자료를 넣으면 물을 수 있어요/],
    [{ sources: [source(1, { status: 'reading' })] }, /자료를 읽고 있어요/],
    [{ sources: [source(1, { status: 'unreadable', reason: 'locked' })] }, /읽을 수 있는 자료가 없어/],
    [{ sources: [source(1, { ai: false })] }, /모든 자료를 AI에 보내지 않도록/],
    [{ snapshot: { available: false } }, /이 앱에서는/],
  ]
  for (const [init, why] of cases) {
    const { ask, field } = await open(init)
    await type(field(), '질문', 'Enter')
    expect(ask).not.toHaveBeenCalled()
    expect(field().closest('form')!.textContent).toMatch(why)
    cleanup()
  }
})

test('AI에 보내지 않는 주제는 한계를 함께 적고, 업무 주제는 규정을 확인해야 켤 수 있다', async () => {
  const { k } = await open({ topic: { ai: false, kind: 'work' } })
  const update = vi.spyOn(k, 'updateTopic').mockResolvedValue({} as never)
  expect(screen.getByText(/셸을 쓰는 에이전트는 지식 폴더의 파일을 직접 열 수 있어요/)).toBeTruthy()
  await press('주제 설정')
  const save = screen.getByRole<HTMLButtonElement>('button', { name: '저장' })
  fireEvent.click(screen.getByRole('checkbox', { name: /이 주제의 자료를 AI에/ }))
  expect(save.disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox', { name: /회사 규정/ }))
  fireEvent.click(save)
  await flush()
  expect(update).toHaveBeenCalledWith(TOPIC, { ai: true })
})

test('새 주제에서 업무 지식은 보내지 않는 채로 시작한다고 알린다', async () => {
  const { k } = await open()
  const create = vi.spyOn(k, 'createTopic')
  await press('새 주제')
  const work = screen.getByRole('radio', { name: /업무 지식/ })
  expect(work.closest('label')!.textContent).toContain('"AI에 보내지 않음"이 켜진 채로 시작해요')
  fireEvent.click(work)
  const name = screen.getByRole('textbox', { name: '이름' })
  fireEvent.change(name, { target: { value: 'a/b' } })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '만들기' }).disabled).toBe(true)
  fireEvent.change(name, { target: { value: '정산' } })
  await press('만들기')
  expect(create).toHaveBeenCalledWith({ name: '정산', kind: 'work' })
})

test('읽는 중과 읽지 못한 이유를 글로 보이고, 알림이 오면 다시 읽는다', async () => {
  const { state, changed } = await open({
    sources: [source(1, { status: 'reading' }), source(2, { status: 'unreadable', reason: 'blocked' })],
  })
  const row = (n: number) => document.querySelector(`[data-source="${id(n)}"]`)!
  expect(row(1).textContent).toContain('읽는 중')
  expect(row(2).textContent).toContain('글을 읽지 못함: 이 컴퓨터나 내부망의 주소라서')
  state.sources = [source(1)]
  await changed()
  expect(row(1).textContent).toContain('읽을 수 있음')
})

test('끌어 놓은 파일을 하나씩 넣고, 넣지 못한 파일은 이유를 알린다', async () => {
  const { fake, k } = await open()
  const add = vi.spyOn(k, 'add')
  add
    .mockResolvedValueOnce({ source: source(5), duplicate: false })
    .mockResolvedValueOnce({ source: source(1), duplicate: true })
  const files = [new File(['a'], 'a.pdf'), new File(['b'], 'b.md'), new File(['c'], 'c.exe')]
  fireEvent.drop(screen.getByRole('region', { name: '지식' }), { dataTransfer: { types: ['Files'], files } })
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('c.exe PDF, CSV'))
  expect(screen.getByRole('alert').textContent).toContain('b.md 같은 내용의 자료가 이미 있어요')
  expect(fake.held.map((f) => f.name)).toEqual(['a.pdf', 'b.md'])
  expect(add.mock.calls.map(([, q]) => q.kind)).toEqual(['file', 'file'])
})

test('지운 자료를 가리키는 답도 열리고, 원문을 열 수 없다고 알린다', async () => {
  await open({
    answers: [
      answer({
        sentences: [
          {
            text: '그래요.',
            quotes: [{ text: '지운 글', spot: { sourceId: id(7), start: 0, end: 3 } }],
            checked: true,
          },
        ],
        sent: [id(7)],
      }),
    ],
  })
  await flush()
  await press('근거 1, 지운 자료, 원문 열기')
  expect(screen.getByRole('region', { name: '원문' }).textContent).toContain('지운 자료라 원문을 열 수 없어요')
})

test('답과 원문의 HTML은 실행하지 않고 그림은 불러오지 않는다', async () => {
  const evil =
    '<img src=x onerror=alert(1)> <script>alert(1)</script> ![그림](https://example.com/a.png) [열기](javascript:alert(1))'
  await open({
    text: `# 제목\n\n${evil}`,
    answers: [answer({ sentences: [{ text: evil, quotes: [], checked: false }] })],
  })
  fireEvent.click(document.querySelector('[data-source]')!)
  await flush()
  await flush()
  const texts = [document.querySelector('.kn-sentence')!, document.querySelector('.kn-text')!]
  for (const el of texts) {
    expect(el.querySelector('img, script, iframe')).toBeNull()
    expect(el.textContent).toContain('<script>alert(1)</script>')
    expect([...el.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['https://example.com/a.png'])
  }
})

test('마크다운 기호와 표, 되풀이되는 글이 있어도 인용한 자리만 칠한다', () => {
  const marked = (text: string, quote: string, nth = 0) => {
    let start = -1
    for (let i = 0; i <= nth; i++) start = text.indexOf(quote, start + 1)
    const { container, unmount } = render(
      <Markdown text={text} rehypePlugins={[markRange({ start, end: start + quote.length })]} />,
    )
    const marks = [...container.querySelectorAll('.kn-mark')].map((m) => m.textContent)
    const before = container.textContent!.indexOf(marks[0] ?? '')
    unmount()
    return { marks, before }
  }
  expect(marked('가 **나** 다 `라` 마', '**나** 다 `라`').marks).toEqual(['나', ' 다 ', '라'])
  expect(marked('a\\_b\\_c 끝', 'b\\_c').marks).toEqual(['b_c'])
  expect(marked('| 요일 | 때 |\n| --- | --- |\n| 금 | 쉼 |', '금 | 쉼').marks).toEqual(['금', '쉼'])
  expect(marked('A &amp; B 다음', 'B 다음').marks).toEqual(['B 다음'])
  // 두 번 나오는 글은 두 번째만 칠한다.
  const twice = marked('같은 글\n\n사이\n\n같은 글', '같은 글', 1)
  expect(twice.marks).toEqual(['같은 글'])
  expect(marked('앞\n\n```sh\nrun it\n```\n\n뒤', 'run it').marks[0]).toContain('run it')
})
