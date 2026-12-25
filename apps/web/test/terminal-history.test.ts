import { expect, test } from 'vitest'
import type { TerminalConversation } from '@pitter/protocol'
import { translator } from '../src/i18n/index.js'
import { commandRows, mergeTerminalPage } from '../src/terminal/terminal-history.js'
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

test('명령 직전의 행이 없어도 비운 대화와 새 답변을 시각으로 구분한다', () => {
  const commands = [
    { id: '1', text: '/status', sentAt: 1, after: 'start' },
    { id: '2', text: '/clear', sentAt: 3, after: 'gone' },
  ]
  const items = page(0, 'a', 'b', 'new').items!.map((row, i) => ({ ...row, observedAt: 2 + i }))
  const result = commandRows(items, commands, translator('en'))
  expect(result.items.map((i) => i.text)).toEqual(['Ran /status', 'Ran /clear', 'new'])
  expect(result.recall.map((i) => i.text)).toEqual(['/status', '/clear', 'new'])
  expect(result.atClearBoundary).toBe(true)
  expect(commandRows(items.slice(-1), commands, translator('en')).atClearBoundary).toBe(false)
  expect(items).toHaveLength(3)
})
test('시각 없는 대화를 통째로 교체해도 새 답변은 남긴다', () => {
  const commands = [{ id: '1', text: '/clear', sentAt: 1, after: 'old' }]
  const project = (...ids: string[]) =>
    commandRows(page(0, ...ids).items!, commands, translator('ko')).items.map((i) => i.text)
  expect(project('old')).toEqual(['/clear 명령을 실행했습니다.'])
  expect(project('new')).toEqual(['/clear 명령을 실행했습니다.', 'new'])
  expect(project('old', 'new')).toEqual(project('new'))
})
