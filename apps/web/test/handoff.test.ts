import { expect, test, vi } from 'vitest'
import type { TerminalConversation } from '@pitter/protocol'
import { handoffPrompt } from '../src/terminal/handoff.js'

const page: TerminalConversation = {
  agent: 'codex',
  sessionId: 'id',
  incarnation: 'original',
  status: 'idle',
  source: 'a'.repeat(64),
  items: [{ id: 'u', revision: 1, kind: 'user', text: '기존 요청' }],
}
const live = () => true

test('최근 상태는 새로 읽은 마지막 페이지의 끝부분만 보낸다', async () => {
  const read = vi.fn(async () => ({
    ...page,
    beforeOffset: 11,
    items: [{ ...page.items![0]!, text: '앞부분' + 'a'.repeat(38000) + '```끝부분' }],
  }))
  const prompt = await handoffPrompt(page, false, read, live)
  expect(read).toHaveBeenCalledTimes(1)
  expect(prompt).toContain('````text')
  expect(prompt).toContain('끝부분')
  expect(prompt).not.toContain('앞부분')
})
test('전체 기록을 읽는 도중에 원본이 바뀌거나 기록을 다 읽을 수 없으면 넘기지 않는다', async () => {
  for (const change of [
    { incarnation: 'new' },
    { source: 'other' },
    { agent: 'claude' },
    { sessionId: 'new' },
    { limited: true },
    { beforeOffset: 11 },
    { items: [{ ...page.items![0]!, text: '가'.repeat(100000) }] },
  ]) {
    const read = vi
      .fn()
      .mockResolvedValueOnce({ ...page, beforeOffset: 11 })
      .mockResolvedValueOnce({ ...page, ...change })
    await expect(handoffPrompt(page, true, read, live)).rejects.toThrow()
    expect(read).toHaveBeenCalledTimes(2)
  }
})
test('취소한 뒤에는 다음 페이지를 요청하지 않는다', async () => {
  let active = true
  const read = vi.fn(async () => {
    active = false
    return { ...page, beforeOffset: 11 }
  })
  await expect(handoffPrompt(page, true, read, () => active)).rejects.toThrow('changed')
  expect(read).toHaveBeenCalledTimes(1)
})
