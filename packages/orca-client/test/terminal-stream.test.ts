import { expect, test } from 'vitest'
import { createTerminalStreamCallbacks, type TerminalStreamSink } from '../src/terminal-stream.js'

type Call = [string, unknown]

function recordingSink(): { sink: TerminalStreamSink; calls: Call[] } {
  const calls: Call[] = []
  return {
    calls,
    sink: {
      onSnapshot: (s) => calls.push(['snapshot', s]),
      onData: (d) => calls.push(['data', d]),
      onResize: (r) => calls.push(['resize', r]),
      onEnd: (e) => calls.push(['end', e]),
    },
  }
}

const ok = (result: unknown) => ({ id: 'r', ok: true as const, result, _meta: { runtimeId: 'x' } })

test('scrollback·data·fit-override-changed·end 프레임을 sink 호출로 옮긴다', () => {
  const { sink, calls } = recordingSink()
  const cb = createTerminalStreamCallbacks(sink)
  cb.onResponse(
    ok({ type: 'scrollback', serialized: 'hi', lines: [], truncated: false, cwd: '/tmp', cols: 80, rows: 24 }) as never,
  )
  cb.onResponse(ok({ type: 'data', chunk: 'abc' }) as never)
  cb.onResponse(ok({ type: 'fit-override-changed', mode: 'mobile-fit', cols: 40, rows: 20 }) as never)
  cb.onResponse(ok({ type: 'end' }) as never)
  expect(calls).toEqual([
    ['snapshot', { serialized: 'hi', cols: 80, rows: 24, cwd: '/tmp' }],
    ['data', 'abc'],
    ['resize', { mode: 'mobile-fit', cols: 40, rows: 20 }],
    ['end', { reason: 'end' }],
  ])
})

test('모르는 프레임 type이면 메서드와 프레임을 담아 끝낸다', () => {
  const { sink, calls } = recordingSink()
  const cb = createTerminalStreamCallbacks(sink)
  cb.onResponse(ok({ type: 'scrollback', serialized: '', cols: 80, rows: 24 }) as never)
  cb.onResponse(ok({ type: 'brand-new-frame', x: 1 }) as never)
  const [kind, why] = calls.at(-1) ?? []
  expect(kind).toBe('end')
  expect((why as { error: string }).error).toMatch(/terminal\.subscribe.*brand-new-frame/)
})

test('소켓이 닫히면 close code와 reason을 담아 끝낸다', () => {
  const { sink, calls } = recordingSink()
  const cb = createTerminalStreamCallbacks(sink)
  cb.onClose?.(1006, 'orca restarting')
  expect(calls).toEqual([['end', { code: 1006, reason: 'orca restarting' }]])
})

test('끝난 뒤에는 더 부르지 않는다', () => {
  const { sink, calls } = recordingSink()
  const cb = createTerminalStreamCallbacks(sink)
  cb.onResponse(ok({ type: 'end' }) as never)
  cb.onClose?.(1000, '')
  expect(calls).toHaveLength(1)
})

test('오류 응답이면 오류 코드를 담아 끝낸다', () => {
  const { sink, calls } = recordingSink()
  const cb = createTerminalStreamCallbacks(sink)
  cb.onResponse({ id: 'r', ok: false, error: { code: 'terminal_not_found', message: 'gone' }, _meta: {} } as never)
  expect(calls).toEqual([['end', { error: 'terminal.subscribe: terminal_not_found: gone' }]])
})
