import { test, expect } from 'vitest'
import { createAgentStreamCallbacks } from '../src/agent-session.js'
test('추천이 없는 갱신과 추천 지우기를 구분하며 잘못된 추천은 본문에 영향을 주지 않는다', () => {
  const results: unknown[] = []
  const cb = createAgentStreamCallbacks('s', {
    onPage() {},
    onBatch: (b) => results.push(b.promptSuggestion),
    onEnd: () => {
      throw new Error('unexpected end')
    },
  })
  for (const promptSuggestion of [{ id: 'a', text: '질문' }, undefined, null, { text: 3 }])
    cb.onResponse({ id: '1', ok: true, result: { type: 'batch', batch: { items: [] }, promptSuggestion } })
  expect(results).toEqual([{ id: 'a', text: '질문' }, undefined, null, null])
})
