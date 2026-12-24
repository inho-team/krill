import { expect, test } from 'vitest'
import type { TerminalConversation } from '@pitter/protocol'
import { mergeTerminalPage } from '../src/terminal/terminal-history.js'
const page = (beforeOffset: number | undefined, ...ids: string[]): TerminalConversation => ({
  source: 'a',
  sessionId: 's',
  agent: 'claude',
  incarnation: 'i',
  status: 'idle',
  beforeOffset,
  items: ids.map((id) => ({ kind: 'assistant', id, revision: 0, text: id })),
})
test('오래된 페이지와 최신 응답이 겹쳐도 같은 행은 한 번만 최신 내용으로 표시한다', () => {
  const prev = mergeTerminalPage(page(90, 'b', 'c'), page(50, 'a', 'b'), true)
  const fresh = page(100, 'c', 'd')
  fresh.items![0]!.text = '수정'
  const result = mergeTerminalPage(prev, fresh, false)
  expect(result.items?.map((i) => i.text)).toEqual(['a', 'b', '수정', 'd'])
  expect(result.beforeOffset).toBe(50)
})
test('실행이나 원본이 바뀌거나 두 페이지가 끊기면 오래된 기록을 섞지 않는다', () => {
  const prev = page(40, 'a', 'b')
  for (const next of [
    page(200, 'c', 'd'),
    { ...page(50, 'b', 'c'), source: 'other' },
    { ...page(50, 'b', 'c'), incarnation: 'new' },
    page(undefined, 'b', 'c'),
  ]) {
    expect(mergeTerminalPage(prev, next, false)).toBe(next)
  }
})
