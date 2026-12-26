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

test('attaches and removes files, sends without text, and clears after everything is sent', async () => {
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

test('when sending fails, keeps the text and files and reports it only once', async () => {
  const { fake, store, last } = await setup()
  pick(new File(['b'], 'b.pdf'))
  fireEvent.change(box(), { target: { value: 'Please look' } })
  fireEvent.click(button('보내기'))
  await flush()
  const { reqId } = last('agent.send')!
  await act(async () => fake.emit({ v: 1, type: 'error', reqId: reqId!, code: 'internal', message: 'It is full' }))
  expect(store.get().notices.map((n) => n.message)).toEqual(['It is full'])
  expect(box().value).toBe('Please look')
  expect(screen.getByText('b.pdf')).toBeTruthy()
  expect(button('보내기')).toHaveProperty('disabled', false)
})

test('a failed upload in a new chat can be sent again', async () => {
  const { fake, store } = await setup(true)
  fake.holdFail = new Error('cut off')
  pick(new File(['b'], 'b.pdf'))
  fireEvent.click(button('보내기'))
  await flush()
  expect(fake.sent.some((m) => m.type === 'agent.create')).toBe(false)
  expect((store.get().tabs[0] as AgentTab).pendingText).toBeUndefined()
  expect(screen.getByText('b.pdf')).toBeTruthy()
})

test('pasting an image attaches it, and pastes the text if text comes along', async () => {
  await setup()
  const file = new File(['a'], 'shot.png', { type: 'image/png' })
  const data = (text: string) => ({ files: [file], items: [], getData: () => text })
  fireEvent.paste(box(), { clipboardData: data('Text of the table') })
  expect(screen.queryByText('shot.png')).toBeNull()
  fireEvent.paste(box(), { clipboardData: data('') })
  expect(screen.getByText('shot.png')).toBeTruthy()
})

test('files over the limit are not attached, and the reason is shown', async () => {
  await setup()
  const big = new File(['x'], 'big.mov')
  Object.defineProperty(big, 'size', { value: 51 * 1024 * 1024 })
  pick(big, new File(['b'], 'b.pdf'))
  expect(screen.getByRole('alert').textContent).toContain('big.mov')
  expect(screen.getByText('b.pdf')).toBeTruthy()
})

test('the permission changes after the device accepts it, and full access asks once more', async () => {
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

test('when the device refuses, the shown permission stays', async () => {
  const { fake, store, last, options } = await setup()
  await options('ask')
  fireEvent.click(button(/^권한/))
  await flush()
  fireEvent.click(screen.getByRole('menuitemradio', { name: /자동 검토/ }))
  const { reqId } = last('agent.setOption')!
  await act(async () =>
    fake.emit({ v: 1, type: 'error', reqId: reqId!, code: 'bad_request', message: 'not available' }),
  )
  expect(button(/^권한/).getAttribute('aria-label')).toBe('권한 항상 묻기')
  expect(store.get().notices.map((n) => n.message)).toEqual(['not available'])
})

test('the permission chosen in a new chat goes into the first send', async () => {
  const { last, options } = await setup(true)
  fireEvent.click(button(/^권한/))
  await flush()
  await options()
  fireEvent.click(screen.getByRole('menuitemradio', { name: /편집 자동 승인/ }))
  await flush()
  fireEvent.change(box(), { target: { value: 'Start' } })
  fireEvent.click(button('보내기'))
  expect(last('agent.create')).toMatchObject({ text: 'Start', permissionMode: 'accept-edits' })
})

const model = { id: 'm', label: 'Sense', where: 'device', recommended: true, state: 'none' } as const
test('with dictation off, does not change device settings until a choice is made', async () => {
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
  fake.speech.chunk = async () => ({ text: 'the margins' })
  fake.speech.finish = async () => ({ text: 'fix the margins' })
  fireEvent.change(box(), { target: { value: 'Here' } })
  box().setSelectionRange(4, 4)
  fireEvent.click(button('음성 입력'))
  await flush()
  await flush()
  expect(screen.getByText('the margins')).toBeTruthy()
  fireEvent.click(button('음성 입력 끝내기'))
  await flush()
  expect(box().value).toBe('Here fix the margins')
})

test('cancelling voice input discards what was heard', async () => {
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

test('does not send during composition or without the modifier key', async () => {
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

test('hold-to-record ends when the key is released, and does not start if released before it is ready', async () => {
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

test('applies the personal dictionary to interim results and the input, and protects the spellings on the device', async () => {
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

test('a reply with a file quotes the original, and the quote clears once the host confirms delivery', async () => {
  const { fake, last } = await setup()
  await act(async () =>
    fake.emit({
      v: 1,
      type: 'agent.snapshot',
      hostId: 'h1',
      sessionId: 's1',
      working: false,
      items: [{ kind: 'user', id: 'u', revision: 1, text: 'First question' }],
    }),
  )
  fireEvent.click(button('답장'))
  pick(new File(['details'], 'notes.txt', { type: 'text/plain' }))
  fireEvent.change(box(), { target: { value: 'Follow-up question' } })
  fireEvent.click(button('보내기'))
  await flush()
  const sent = last('agent.send')!
  expect(sent.text).toBe('> Replying to my earlier message:\n> First question\n\nFollow-up question')
  expect(document.querySelector('.chat-reply')).toBeTruthy()
  await act(async () => fake.emit({ v: 1, type: 'agent.done', reqId: sent.reqId! }))
  expect(document.querySelector('.chat-reply')).toBeNull()
})

test('counts only images among attachments, and renumbers later references when an earlier image of the same name is removed', async () => {
  const { fake, last } = await setup()
  const image = () => new File(['x'], 'image.png', { type: 'image/png' })
  const field = box()
  fireEvent.change(field, { target: { value: 'a swap b' } })
  field.setSelectionRange(2, 6)
  pick(image(), new File(['doc'], 'a.pdf'), image())
  expect(screen.getByRole('button', { name: /이미지 #2: image.png/ })).toBeTruthy()
  fireEvent.click(screen.getAllByRole('button', { name: 'image.png 빼기' })[0]!)
  fireEvent.change(field, { target: { value: 'and ' + field.value, selectionStart: 4 } })
  fireEvent.click(button('보내기'))
  await flush()
  expect(fake.held.map((f) => f.name)).toEqual(['a.pdf', 'image.png'])
  expect(last('agent.send')).toMatchObject({ text: 'and a [Image #1] b' })
})

test('continuing a numbered list and renumbering later items keeps the image reference in between', async () => {
  const { last } = await setup()
  const field = box()
  fireEvent.change(field, { target: { value: '1. one\n2. file\n3. next' } })
  field.setSelectionRange(14, 14)
  pick(new File(['x'], 'image.png', { type: 'image/png' }))
  field.setSelectionRange(6, 6)
  fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })
  expect(field.selectionStart).toBe(10)
  fireEvent.click(button('보내기'))
  await flush()
  expect(last('agent.send')).toMatchObject({ text: '1. one\n2. \n3. file [Image #1]\n4. next' })
})

test('removing an attachment preserves the same number typed by hand and numbers inside code', async () => {
  await setup()
  const text = '[Image #1] and `[Image #1]` '
  fireEvent.change(box(), { target: { value: text } })
  box().setSelectionRange(text.length, text.length)
  pick(new File(['x'], 'a.png', { type: 'image/png' }))
  fireEvent.click(button('a.png 빼기'))
  expect(box().value).toBe(text)
})

test('cutting a selection that contains an image reference copies its plain text number and keeps the image', async () => {
  await setup()
  const field = box()
  fireEvent.change(field, { target: { value: 'use pic now' } })
  field.setSelectionRange(4, 7)
  pick(new File(['x'], 'a.png', { type: 'image/png' }))
  field.setSelectionRange(4, field.value.indexOf(' now'))
  const setData = vi.fn()
  fireEvent.cut(field, { clipboardData: { setData } })
  expect(setData).toHaveBeenCalledWith('text/plain', '[Image #1]')
  expect(field.value).toBe('use  now')
  expect(button('a.png 빼기')).toBeTruthy()
})

test('finds and inserts teams and agents with @', async () => {
  const { fake, last } = await setup()
  const base = { color: '#4B76D1', role: '검토', engine: 'codex' as const, instructions: '', createdAt: 1 }
  const personality = DEFAULT_PERSONALITY
  act(() =>
    fake.emit({
      v: 1,
      type: 'teams.changed',
      teams: [],
      members: [
        { id: 'a', name: 'Minsu', personality, ...base },
        { id: 'b', name: 'Seoha', personality, ...base },
      ],
    }),
  )
  const field = box()
  fireEvent.change(field, { target: { value: '@Min', selectionStart: 4, selectionEnd: 4 } })
  await flush()
  const options = screen.getAllByRole('option')
  expect(options[0]!.textContent).toContain('@Minsu')
  expect(options.some((o) => o.textContent?.includes('Seoha'))).toBe(false)
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(field.value).toBe('@Minsu ')
  expect(last('agent.send')).toBeUndefined()
})
