import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import { DEFAULT_PERSONALITY, type ClientMessage, type SpeechSetup } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { AgentPane } from '../src/agent/AgentPane.js'
import { createPitterStore, usePitter, type AgentTab, type PitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

vi.mock('../src/voice/recorder.js', () => ({
  recordMic: async (on: (s: Float32Array) => void) => {
    on(new Float32Array(8000))
    return { stop: async () => undefined }
  },
}))
URL.createObjectURL = () => 'blob:x'
URL.revokeObjectURL = () => undefined
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

function Pane({ store }: { store: PitterStore }) {
  const tab = usePitter(store, (s) => s.tabs[0]) as AgentTab
  return (
    <I18nProvider lang="ko">
      <AgentPane store={store} tab={tab} active />
    </I18nProvider>
  )
}
async function setup(fresh = false, modified = false) {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  fake.emit({ v: 1, type: 'agents.changed', hostId: 'h1', sessions: [summary()], available: ['claude'] })
  if (fresh) store.startAgent({ hostId: 'h1', worktreeId: 'wt-main' }, 'claude')
  else store.attachAgent('h1', 's1')
  if (modified) fake.settings = { ...fake.settings, chatSendShortcut: 'mod-enter' }
  render(
    <SettingsProvider client={fake.client} hosts={[]} notify={() => undefined}>
      <Pane store={store} />
    </SettingsProvider>,
  )
  await flush()
  const last = <T extends ClientMessage['type']>(type: T) =>
    fake.sent.findLast((m): m is Extract<ClientMessage, { type: T }> => m.type === type)
  const options = (permissionMode?: string) =>
    act(async () => {
      fake.emit({
        v: 1,
        type: 'agent.optionsResult',
        reqId: last('agent.options')!.reqId,
        models: [{ id: 'm', label: 'M', isDefault: true, efforts: [] }],
        current: permissionMode ? { permissionMode } : {},
        permissionModes: ['ask', 'accept-edits', 'auto', 'full-access'],
      })
    })
  return { fake, store, last, options }
}
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const box = () => screen.getByRole<HTMLTextAreaElement>('textbox')
const pick = (...files: File[]) =>
  fireEvent.change(document.querySelector('[data-attach-input]')!, { target: { files } })

test('파일을 붙이고 빼고, 글 없이도 보낸다. 다 보낸 뒤에 비운다', async () => {
  const { fake, last } = await setup()
  pick(new File(['a'], 'a.png', { type: 'image/png' }), new File(['b'], 'b.pdf'))
  fireEvent.click(button('a.png 빼기'))
  expect(screen.queryByText('a.png')).toBeNull()
  fireEvent.click(button('보내기'))
  await flush()
  expect(button('보내기').getAttribute('aria-busy')).toBe('true')
  expect(button('보내기')).toHaveProperty('disabled', true)
  expect(fake.held.map((f) => f.name)).toEqual(['b.pdf'])
  const sent = last('agent.send')!
  expect(sent).toMatchObject({ text: '', files: [expect.any(String)] })
  expect(screen.getByText('b.pdf')).toBeTruthy()
  await act(async () => fake.emit({ v: 1, type: 'agent.done', reqId: sent.reqId! }))
  expect(screen.queryByText('b.pdf')).toBeNull()
})

test('보내지 못하면 글과 파일을 남기고 한 번만 알린다', async () => {
  const { fake, store, last } = await setup()
  pick(new File(['b'], 'b.pdf'))
  fireEvent.change(box(), { target: { value: '봐 줘' } })
  fireEvent.click(button('보내기'))
  await flush()
  const { reqId } = last('agent.send')!
  await act(async () => fake.emit({ v: 1, type: 'error', reqId: reqId!, code: 'internal', message: '가득 찼다' }))
  expect(store.get().notices.map((n) => n.message)).toEqual(['가득 찼다'])
  expect(box().value).toBe('봐 줘')
  expect(screen.getByText('b.pdf')).toBeTruthy()
  expect(button('보내기')).toHaveProperty('disabled', false)
})

test('새 채팅에서 올리지 못하면 다시 보낼 수 있다', async () => {
  const { fake, store } = await setup(true)
  fake.holdFail = new Error('끊겼다')
  pick(new File(['b'], 'b.pdf'))
  fireEvent.click(button('보내기'))
  await flush()
  expect(fake.sent.some((m) => m.type === 'agent.create')).toBe(false)
  expect((store.get().tabs[0] as AgentTab).pendingText).toBeUndefined()
  expect(screen.getByText('b.pdf')).toBeTruthy()
})

test('그림을 붙여 넣으면 첨부하고, 글이 함께 있으면 글을 붙인다', async () => {
  await setup()
  const file = new File(['a'], 'shot.png', { type: 'image/png' })
  const data = (text: string) => ({ files: [file], items: [], getData: () => text })
  fireEvent.paste(box(), { clipboardData: data('표의 글') })
  expect(screen.queryByText('shot.png')).toBeNull()
  fireEvent.paste(box(), { clipboardData: data('') })
  expect(screen.getByText('shot.png')).toBeTruthy()
})

test('한도를 넘는 파일은 붙이지 않고 이유를 보인다', async () => {
  await setup()
  const big = new File(['x'], 'big.mov')
  Object.defineProperty(big, 'size', { value: 51 * 1024 * 1024 })
  pick(big, new File(['b'], 'b.pdf'))
  expect(screen.getByRole('alert').textContent).toContain('big.mov')
  expect(screen.getByText('b.pdf')).toBeTruthy()
})

test('권한은 기기가 받아들인 뒤에 바뀌고, 전체 허용은 한 번 더 묻는다', async () => {
  const { fake, last, options } = await setup()
  await options('ask')
  fireEvent.click(button(/^권한/))
  await flush()
  fireEvent.click(screen.getByRole('menuitemradio', { name: /전체 허용/ }))
  expect(last('agent.setOption')).toBeUndefined()
  fireEvent.click(button('전체 허용'))
  const m = last('agent.setOption')!
  expect(m).toMatchObject({ key: 'permissionMode', value: 'full-access', sessionId: 's1' })
  expect(button(/^권한/).getAttribute('aria-label')).toBe('권한 항상 묻기')
  await act(async () => fake.emit({ v: 1, type: 'agent.done', reqId: m.reqId! }))
  expect(button(/^권한/).getAttribute('aria-label')).toBe('권한 전체 허용')
})

test('기기가 거절하면 보이는 권한은 그대로다', async () => {
  const { fake, store, last, options } = await setup()
  await options('ask')
  fireEvent.click(button(/^권한/))
  await flush()
  fireEvent.click(screen.getByRole('menuitemradio', { name: /자동 검토/ }))
  const { reqId } = last('agent.setOption')!
  await act(async () => fake.emit({ v: 1, type: 'error', reqId: reqId!, code: 'bad_request', message: '쓸 수 없다' }))
  expect(button(/^권한/).getAttribute('aria-label')).toBe('권한 항상 묻기')
  expect(store.get().notices.map((n) => n.message)).toEqual(['쓸 수 없다'])
})

test('새 채팅에서 고른 권한을 첫 보내기에 싣는다', async () => {
  const { last, options } = await setup(true)
  fireEvent.click(button(/^권한/))
  await flush()
  await options()
  fireEvent.click(screen.getByRole('menuitemradio', { name: /편집 자동 승인/ }))
  await flush()
  fireEvent.change(box(), { target: { value: '시작' } })
  fireEvent.click(button('보내기'))
  expect(last('agent.create')).toMatchObject({ text: '시작', permissionMode: 'accept-edits' })
})

const model = { id: 'm', label: 'Sense', where: 'device', recommended: true, state: 'none' } as const
test('받아쓰기가 꺼져 있으면 고를 때까지 기기 설정을 바꾸지 않는다', async () => {
  const { fake } = await setup()
  let state: SpeechSetup = { enabled: false, models: [{ ...model, state: 'ready' }] }
  fake.speech.setup = async () => state
  fireEvent.click(button('음성 입력'))
  await flush()
  expect(fake.speechCalls).toEqual([])
  fireEvent.click(button('Sense 이 모델 쓰기'))
  await flush()
  expect(fake.speechCalls).toEqual(['use m'])
  expect(screen.queryByRole('dialog')).toBeNull()
  state = { enabled: true, modelId: 'm', models: [{ ...model, state: 'ready' }] }
  fake.speech.chunk = async () => ({ text: '여백을' })
  fake.speech.finish = async () => ({ text: '여백을 고쳐 줘' })
  fireEvent.change(box(), { target: { value: '여기' } })
  box().setSelectionRange(2, 2)
  fireEvent.click(button('음성 입력'))
  await flush()
  await flush()
  expect(screen.getByText('여백을')).toBeTruthy()
  fireEvent.click(button('음성 입력 끝내기'))
  await flush()
  expect(box().value).toBe('여기 여백을 고쳐 줘')
})

test('음성 입력을 취소하면 들은 것을 버린다', async () => {
  const { fake } = await setup()
  fake.speech.setup = async () => ({ enabled: true, modelId: 'm', models: [{ ...model, state: 'ready' }] })
  fireEvent.click(button('음성 입력'))
  await flush()
  fireEvent.click(button('음성 입력 취소'))
  await flush()
  expect(fake.speechCalls.at(-1)).toBe('cancel')
  expect(box().value).toBe('')
  expect(button('음성 입력')).toBeTruthy()
})

test('조합 중이거나 보조 키가 없으면 보내지 않는다', async () => {
  const { last } = await setup(false, true)
  fireEvent.change(box(), { target: { value: '확인' } })
  fireEvent.keyDown(box(), { key: 'Enter' })
  fireEvent.keyDown(box(), { key: 'Enter', ctrlKey: true, isComposing: true })
  fireEvent.keyDown(box(), { key: 'Enter', ctrlKey: true, shiftKey: true })
  expect(last('agent.send')).toBeUndefined()
  fireEvent.keyDown(box(), { key: 'Enter', ctrlKey: true })
  await flush()
  expect(last('agent.send')).toMatchObject({ text: '확인' })
})

test('누르는 동안 녹음은 키를 놓으면 끝나며 준비 전에 놓으면 시작하지 않는다', async () => {
  const { fake } = await setup()
  fake.speech.setup = async () => ({
    enabled: true,
    mode: 'hold',
    modelId: 'm',
    models: [{ ...model, state: 'ready' }],
  })
  const mic = button('음성 입력')
  fireEvent.keyDown(mic, { key: ' ' })
  fireEvent.keyUp(mic, { key: ' ' })
  await flush()
  expect(fake.speechCalls).toEqual([])
  fireEvent.keyDown(mic, { key: ' ' })
  await flush()
  await flush()
  expect(button('음성 입력 끝내기')).toBeTruthy()
  fireEvent.keyUp(mic, { key: ' ' })
  await flush()
  expect(button('음성 입력')).toBeTruthy()
})

test('개인 사전을 중간 결과와 입력창에 적용하고 기기의 표기를 보호한다', async () => {
  const { saveVocabulary, vocabulary } = await import('../src/voice/vocabulary.js')
  const prev = vocabulary('h1')
  const data = {
    language: 'ko' as const,
    removeFillers: true,
    terms: [
      { term: 'Pitter', heardAs: '피터' },
      { term: 'Other', heardAs: 'Orca' },
    ],
  }
  expect(saveVocabulary('h1', prev, data)).toBe(true)
  try {
    const { fake } = await setup()
    fake.speech.setup = async () => ({ enabled: true, modelId: 'm', models: [{ ...model, state: 'ready' }] })
    fake.speech.manage = async () => ({ terms: [{ term: 'Orca' }] })
    fake.speech.chunk = async () => ({ text: '음, 피터에서' })
    fake.speech.finish = async () => ({ text: '음, 피터에서 Orca 설정을 열어 줘.' })
    fireEvent.click(button('음성 입력'))
    await flush()
    await flush()
    expect(screen.getByText('Pitter에서')).toBeTruthy()
    fireEvent.click(button('음성 입력 끝내기'))
    await flush()
    expect(box().value).toBe('Pitter에서 Orca 설정을 열어 줘.')
  } finally {
    saveVocabulary('h1', data, prev)
  }
})

test('파일을 붙인 답장은 원문을 인용하며 호스트가 전송을 확인하면 인용을 지운다', async () => {
  const { fake, last } = await setup()
  await act(async () =>
    fake.emit({
      v: 1,
      type: 'agent.snapshot',
      hostId: 'h1',
      sessionId: 's1',
      working: false,
      items: [{ kind: 'user', id: 'u', revision: 1, text: '처음 질문' }],
    }),
  )
  fireEvent.click(button('답장'))
  pick(new File(['details'], 'notes.txt', { type: 'text/plain' }))
  fireEvent.change(box(), { target: { value: '추가 질문' } })
  fireEvent.click(button('보내기'))
  await flush()
  const sent = last('agent.send')!
  expect(sent.text).toBe('> Replying to my earlier message:\n> 처음 질문\n\n추가 질문')
  expect(document.querySelector('.chat-reply')).toBeTruthy()
  await act(async () => fake.emit({ v: 1, type: 'agent.done', reqId: sent.reqId! }))
  expect(document.querySelector('.chat-reply')).toBeNull()
})

test('첨부에서 문서를 빼고 그림만 세며, 같은 이름의 앞 그림을 지우면 뒤 참조를 다시 매긴다', async () => {
  const { fake, last } = await setup()
  const image = () => new File(['x'], '그림.png', { type: 'image/png' })
  const field = box()
  fireEvent.change(field, { target: { value: '앞 교체 뒤' } })
  field.setSelectionRange(2, 4)
  pick(image(), new File(['doc'], 'a.pdf'), image())
  expect(screen.getByRole('button', { name: /이미지 #2: 그림.png/ })).toBeTruthy()
  fireEvent.click(screen.getAllByRole('button', { name: '그림.png 빼기' })[0]!)
  fireEvent.change(field, { target: { value: '추가 ' + field.value, selectionStart: 3 } })
  fireEvent.click(button('보내기'))
  await flush()
  expect(fake.held.map((f) => f.name)).toEqual(['a.pdf', '그림.png'])
  expect(last('agent.send')).toMatchObject({ text: '추가 앞 [Image #1] 뒤' })
})

test('번호 목록을 이어 쓰고 다음 항목을 다시 매겨도 사이의 그림 참조는 유지한다', async () => {
  const { last } = await setup()
  const field = box()
  fireEvent.change(field, { target: { value: '1. 첫 글\n2. 첨부\n3. 다음 글' } })
  field.setSelectionRange(12, 12)
  pick(new File(['x'], '그림.png', { type: 'image/png' }))
  field.setSelectionRange(6, 6)
  fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })
  expect(field.selectionStart).toBe(10)
  fireEvent.click(button('보내기'))
  await flush()
  expect(last('agent.send')).toMatchObject({ text: '1. 첫 글\n2. \n3. 첨부 [Image #1]\n4. 다음 글' })
})

test('첨부를 지워도 직접 쓴 같은 번호와 코드 안의 번호는 보존한다', async () => {
  await setup()
  const text = '[Image #1] 및 `[Image #1]` '
  fireEvent.change(box(), { target: { value: text } })
  box().setSelectionRange(text.length, text.length)
  pick(new File(['x'], 'a.png', { type: 'image/png' }))
  fireEvent.click(button('a.png 빼기'))
  expect(box().value).toBe(text)
})

test('그림 참조가 포함된 선택 영역을 잘라내면 일반 텍스트 번호를 복사하고 그림은 남긴다', async () => {
  await setup()
  const field = box()
  fireEvent.change(field, { target: { value: '요청 그림 뒤' } })
  field.setSelectionRange(3, 5)
  pick(new File(['x'], 'a.png', { type: 'image/png' }))
  field.setSelectionRange(3, field.value.indexOf(' 뒤'))
  const setData = vi.fn()
  fireEvent.cut(field, { clipboardData: { setData } })
  expect(setData).toHaveBeenCalledWith('text/plain', '[Image #1]')
  expect(field.value).toBe('요청  뒤')
  expect(button('a.png 빼기')).toBeTruthy()
})

test('@로 팀과 에이전트를 찾아 넣는다', async () => {
  const { fake, last } = await setup()
  const base = { color: '#4B76D1', role: '검토', engine: 'codex' as const, instructions: '', createdAt: 1 }
  const personality = DEFAULT_PERSONALITY
  act(() =>
    fake.emit({
      v: 1,
      type: 'teams.changed',
      teams: [],
      members: [
        { id: 'a', name: '민수', personality, ...base },
        { id: 'b', name: '서하', personality, ...base },
      ],
    }),
  )
  const field = box()
  fireEvent.change(field, { target: { value: '@민', selectionStart: 2, selectionEnd: 2 } })
  await flush()
  const options = screen.getAllByRole('option')
  expect(options[0]!.textContent).toContain('@민수')
  expect(options.some((o) => o.textContent?.includes('서하'))).toBe(false)
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(field.value).toBe('@민수 ')
  expect(last('agent.send')).toBeUndefined()
})
