import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import type { ClientMessage, SpeechSetup } from '@pitter/protocol'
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
  if (modified) fake.settings = { ...fake.settings, sendKey: 'modEnter' }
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
  fireEvent.click(button('권한'))
  await flush()
  fireEvent.click(screen.getByRole('menuitemradio', { name: /전체 허용/ }))
  expect(last('agent.setOption')).toBeUndefined()
  fireEvent.click(button('전체 허용'))
  const m = last('agent.setOption')!
  expect(m).toMatchObject({ key: 'permissionMode', value: 'full-access', sessionId: 's1' })
  expect(button('권한').textContent).toBe('항상 묻기')
  await act(async () => fake.emit({ v: 1, type: 'agent.done', reqId: m.reqId! }))
  expect(button('권한').textContent).toBe('전체 허용')
})

test('기기가 거절하면 보이는 권한은 그대로다', async () => {
  const { fake, store, last, options } = await setup()
  await options('ask')
  fireEvent.click(button('권한'))
  await flush()
  fireEvent.click(screen.getByRole('menuitemradio', { name: /자동 검토/ }))
  const { reqId } = last('agent.setOption')!
  await act(async () => fake.emit({ v: 1, type: 'error', reqId: reqId!, code: 'bad_request', message: '쓸 수 없다' }))
  expect(button('권한').textContent).toBe('항상 묻기')
  expect(store.get().notices.map((n) => n.message)).toEqual(['쓸 수 없다'])
})

test('새 채팅에서 고른 권한을 첫 보내기에 싣는다', async () => {
  const { last, options } = await setup(true)
  fireEvent.click(button('권한'))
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
  fireEvent.keyDown(box(), { key: 'Enter', metaKey: true, shiftKey: true })
  expect(last('agent.send')).toBeUndefined()
  fireEvent.keyDown(box(), { key: 'Enter', metaKey: true })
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
