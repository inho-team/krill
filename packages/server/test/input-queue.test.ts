import { expect, test } from 'vitest'
import { InputQueue } from '../src/terminals/input-queue.js'

test('input that arrives while sending keeps its order and goes in one piece', async () => {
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

// A shell that gets "command1\rcommand2\r" at once does not run the second command. What follows input ending in Enter is sent separately.
test('input ending in Enter and the input after it are not joined', async () => {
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
  q.push('x')
  q.push('ls\r')
  q.push('pw')
  q.push('d\r')
  q.push('a\rb\r')
  release()
  await new Promise((r) => setTimeout(r, 0))
  expect(sent).toEqual(['x', 'ls\r', 'pwd\r', 'a\rb\r'])
})
