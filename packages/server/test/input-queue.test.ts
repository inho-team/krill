import { expect, test } from 'vitest'
import { InputQueue } from '../src/input-queue.js'

test('보내는 중 들어온 입력은 순서를 지켜 한 번에 보낸다', async () => {
  const sent: string[] = []
  let release!: () => void
  const first = new Promise<void>((r) => (release = r))
  let calls = 0
  const q = new InputQueue(
    async (d) => {
      sent.push(d)
      if (calls++ === 0) await first
    },
    () => undefined,
  )
  q.push('a')
  q.push('b')
  q.push('c')
  release()
  await new Promise((r) => setTimeout(r, 0))
  expect(sent).toEqual(['a', 'bc'])
})
