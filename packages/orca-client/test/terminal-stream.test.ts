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

test('turns scrollback, data, fit-override-changed and end frames into sink calls', () => {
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

test('ends with the method and frame for an unknown frame type', () => {
  const { sink, calls } = recordingSink()
  const cb = createTerminalStreamCallbacks(sink)
  cb.onResponse(ok({ type: 'scrollback', serialized: '', cols: 80, rows: 24 }) as never)
  cb.onResponse(ok({ type: 'brand-new-frame', x: 1 }) as never)
  const [kind, why] = calls.at(-1) ?? []
  expect(kind).toBe('end')
  expect((why as { error: string }).error).toMatch(/terminal\.subscribe.*brand-new-frame/)
})

test('ends with the close code and reason when the socket closes', () => {
  const { sink, calls } = recordingSink()
  const cb = createTerminalStreamCallbacks(sink)
  cb.onClose?.(1006, 'orca restarting')
  expect(calls).toEqual([['end', { code: 1006, reason: 'orca restarting' }]])
})

test('makes no more calls after the end', () => {
  const { sink, calls } = recordingSink()
  const cb = createTerminalStreamCallbacks(sink)
  cb.onResponse(ok({ type: 'end' }) as never)
  cb.onClose?.(1000, '')
  expect(calls).toHaveLength(1)
})

test('ends with the error code on an error response', () => {
  const { sink, calls } = recordingSink()
  const cb = createTerminalStreamCallbacks(sink)
  cb.onResponse({ id: 'r', ok: false, error: { code: 'terminal_not_found', message: 'gone' }, _meta: {} } as never)
  expect(calls).toEqual([['end', { error: 'terminal.subscribe: terminal_not_found: gone' }]])
})
