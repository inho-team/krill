import { act, renderHook } from '@testing-library/react'
import { createPitterStore } from '../src/api/store.js'
import { fakeClient } from './fake-client.js'
import { expect, test, vi } from 'vitest'
import { useModelConfirmation, terminalModels, needsModelConfirmation } from '../src/terminal/claude-options.js'

test('모델과 추론 강도는 공백과 제어 문자가 없는 단일 인수만 허용한다', () => {
  const row = {
    label: 'Opus',
    isDefault: true,
    efforts: [
      { label: 'High', value: 'high' },
      { label: 'bad', value: 'high\n/quit' },
    ],
  }
  const result = terminalModels(
    ['opus[1m]', 'model name', 'ok\r/quit', '-flag', '\x1b[201~'].map((id) => ({ ...row, id })),
  )
  expect(result).toEqual([{ ...row, id: 'opus[1m]', efforts: [row.efforts[0]] }])
})
test('터미널에서 모델 변경과 캐시 안내를 함께 확인한다', () => {
  expect(needsModelConfirmation('Switch model?')).toBe(false)
  expect(needsModelConfirmation('This conversation is cached for the current model')).toBe(false)
  expect(needsModelConfirmation('Switch\x1b[4Cmodel?\r\nThis conversation is cached for the current model')).toBe(true)
})

test('다른 터미널과 전송 실패, 시간 초과, 세션 전환 뒤의 경고는 무시한다', () => {
  vi.useFakeTimers()
  try {
    const fake = fakeClient()
    const store = createPitterStore(fake.client)
    store.start()
    const show = vi.fn()
    const hook = renderHook((session: string) => useModelConfirmation(store, 'h', 't', session, 'opus'), {
      initialProps: 's',
    })
    const emit = (terminalId = 't') =>
      fake.emit({
        v: 1,
        type: 'terminal.data',
        hostId: 'h',
        terminalId,
        data: 'Switch model? This conversation is cached for the current model',
      })
    const fail = hook.result.current.observeModel(show)
    act(() => {
      emit()
      fail(false)
    })
    expect(show).not.toHaveBeenCalled()
    act(() => {
      hook.result.current.observeModel(show)(true)
      emit('other')
    })
    expect(hook.result.current.checking).toBe(true)
    act(() => {
      vi.advanceTimersByTime(5000)
      emit()
    })
    expect(hook.result.current.checking).toBe(false)
    const stale = hook.result.current.observeModel(show)
    hook.rerender('new')
    act(() => {
      stale(true)
      emit()
    })
    expect(show).not.toHaveBeenCalled()
    act(() => {
      hook.result.current.observeModel(show)(true)
      emit()
      emit()
    })
    expect(show).toHaveBeenCalledTimes(1)
    hook.unmount()
  } finally {
    vi.useRealTimers()
  }
})
