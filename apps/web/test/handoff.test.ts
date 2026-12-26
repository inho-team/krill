import { expect, test, vi } from 'vitest'
import type { TerminalConversation } from '@pitter/protocol'
import { handoffPrompt } from '../src/terminal/handoff.js'

const page: TerminalConversation = {
  agent: 'codex',
  sessionId: 'id',
  incarnation: 'original',
  status: 'idle',
  source: 'a'.repeat(64),
  items: [{ id: 'u', revision: 1, kind: 'user', text: 'Existing request' }],
}
const live = () => true

test('the recent state sends only the end of the freshly read last page', async () => {
  const read = vi.fn(async () => ({
    ...page,
    beforeOffset: 11,
    items: [{ ...page.items![0]!, text: 'FIRST PART' + 'a'.repeat(38000) + '```LAST PART' }],
  }))
  const prompt = await handoffPrompt(page, false, read, live)
  expect(read).toHaveBeenCalledTimes(1)
  expect(prompt).toContain('````text')
  expect(prompt).toContain('LAST PART')
  expect(prompt).not.toContain('FIRST PART')
})
test('does not hand off if the source changes while the full history is read or it cannot be read to the end', async () => {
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
test('requests no further page after cancelling', async () => {
  let active = true
  const read = vi.fn(async () => {
    active = false
    return { ...page, beforeOffset: 11 }
  })
  await expect(handoffPrompt(page, true, read, () => active)).rejects.toThrow('changed')
  expect(read).toHaveBeenCalledTimes(1)
})
