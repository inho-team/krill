import { beforeEach, expect, test, vi } from 'vitest'

const calls: { method: string; params: unknown }[] = []
let result: unknown
let error: string | undefined
vi.mock('../src/orca-runtime.js', () => ({
  orca: {
    configureRemoteRuntimeE2EEV2HostLatch: () => undefined,
    sendRemoteRuntimeRequestOnSocket: async (_c: unknown, method: string, params: unknown) => {
      calls.push({ method, params })
      return error
        ? { id: 'x', ok: false, error: { code: 'runtime_error', message: error } }
        : { id: 'x', ok: true, result }
    },
  },
}))
const { orcaSpeech, SpeechRefused } = await import('../src/speech.js')
const { setOrcaClientHome } = await import('../src/rpc.js')
setOrcaClientHome('/tmp/krill-speech-test')
const conn = {} as never
beforeEach(() => {
  calls.length = 0
  error = undefined
})
const model = {
  id: 'm',
  label: 'M',
  provider: 'local',
  sizeBytes: 10,
  recommended: true,
  status: 'extracting',
  progress: 1,
}

test('받아쓰기 준비 상태를 화면 모양으로 바꾼다', async () => {
  result = {
    enabled: false,
    selectedModelId: '',
    dictationMode: 'toggle',
    models: [
      model,
      { ...model, id: 'c', provider: 'openai', sizeBytes: null, recommended: false, status: 'ready', progress: null },
    ],
  }
  expect(await orcaSpeech.setup(conn, 'ko')).toEqual({
    mode: 'auto',
    enabled: false,
    models: [
      {
        id: 'm',
        label: 'M',
        where: 'device',
        sizeBytes: 10,
        recommended: true,
        state: 'downloading',
        unpacking: true,
        progress: 1,
      },
      { id: 'c', label: 'M', where: 'cloud', recommended: false, state: 'ready' },
    ],
  })
  result = { enabled: true, selectedModelId: 'm', models: [{ ...model, status: 'melted' }] }
  await expect(orcaSpeech.setup(conn, 'ko')).rejects.toThrow(/speech\.models\.list/)
})

test('소리를 차례로 보내고 들은 글과 한도를 받는다', async () => {
  result = { dictationId: 'd', revision: 1, text: '안녕', audioLimitReached: true }
  expect(await orcaSpeech.chunk(conn, { id: 'd', seq: 3, audio: 'AAA=' })).toEqual({ text: '안녕', full: true })
  expect(calls[0]).toEqual({
    method: 'speech.dictation.chunk',
    params: { dictationId: 'd', audioBase64: 'AAA=', sampleRate: 16000, seq: 3 },
  })
  result = { dictationId: 'd' }
  expect(await orcaSpeech.chunk(conn, { id: 'd', seq: 4, audio: 'AAA=' })).toEqual({})
})

test('아는 거절은 읽을 수 있는 말로, 모르는 오류는 메서드 이름과 함께 올린다', async () => {
  error = 'voice_dictation_disabled'
  await expect(orcaSpeech.start(conn, { id: 'd' })).rejects.toBeInstanceOf(SpeechRefused)
  error = 'kaboom'
  await expect(orcaSpeech.finish(conn, 'd')).rejects.toThrow(/speech\.dictation\.finish.*kaboom/)
})

test('자동, 토글, 누르기 모드를 두 필드에 맞추고 선택 상태가 바뀐 모델 삭제를 거부한다', async () => {
  result = { enabled: true, selectedModelId: 'm', models: [{ ...model, status: 'ready' }] }
  for (const mode of ['auto', 'toggle', 'hold'] as const) {
    await orcaSpeech.manage(conn, { op: 'mode', mode }, 'ko')
    expect(calls.at(-1)).toEqual({
      method: 'speech.dictation.setup',
      params: {
        locale: 'ko',
        dictationMode: mode === 'hold' ? 'hold' : 'toggle',
        dictationHoldToRecord: mode === 'auto',
      },
    })
  }
  await expect(orcaSpeech.manage(conn, { op: 'delete', modelId: 'm', selected: false }, 'ko')).rejects.toThrow()
  expect(calls.at(-1)?.method).toBe('speech.models.list')
  await orcaSpeech.manage(conn, { op: 'delete', modelId: 'm', selected: true }, 'ko')
  expect(calls.at(-1)?.method).toBe('speech.models.delete')
})
test('키 상태는 원문을 반환하지 않고 기존 키를 동의 없이 교체하지 않는다', async () => {
  result = { configured: true, protection: 'sealed', apiKey: 'test-only' }
  expect(await orcaSpeech.manage(conn, { op: 'keyStatus' }, 'ko')).toEqual({
    key: { configured: true, protection: 'sealed' },
  })
  await expect(orcaSpeech.manage(conn, { op: 'keySet', apiKey: 'test', configured: false }, 'ko')).rejects.toThrow()
  expect(calls.at(-1)?.method).toBe('speech.openAiKey.status')
})

test('받아쓰기 사전은 워크트리 범위를 전달하고 일반 모델 목록에는 노출하지 않는다', async () => {
  const terms = [{ term: 'Pitter', heardAs: '피터' }]
  result = { enabled: true, models: [], selectedModelId: '', dictationTerms: terms }
  expect(await orcaSpeech.manage(conn, { op: 'vocabulary', worktreeId: 'w' }, 'ko')).toEqual({ terms })
  expect(calls.at(-1)).toEqual({ method: 'speech.models.list', params: { locale: 'ko', worktreeId: 'w' } })
  expect(await orcaSpeech.setup(conn, 'ko')).not.toHaveProperty('dictationTerms')
  result = {}
  expect(await orcaSpeech.manage(conn, { op: 'vocabulary' }, 'en')).toEqual({})
})
