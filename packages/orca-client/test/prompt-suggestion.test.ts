import { test, expect } from 'vitest'
import { createAgentStreamCallbacks } from '../src/agent-session.js'
test('distinguishes an update without a suggestion from clearing it, and an invalid suggestion does not affect the body', () => {
  const results: unknown[] = []
  const cb = createAgentStreamCallbacks('s', {
    onPage() {},
    onBatch: (b) => results.push(b.promptSuggestion),
    onEnd: () => {
      throw new Error('unexpected end')
    },
  })
  for (const promptSuggestion of [{ id: 'a', text: 'question' }, undefined, null, { text: 3 }])
    cb.onResponse({ id: '1', ok: true, result: { type: 'batch', batch: { items: [] }, promptSuggestion } })
  expect(results).toEqual([{ id: 'a', text: 'question' }, undefined, null, null])
})
