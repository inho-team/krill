import { expect, test } from 'vitest'
import { InputQueue } from '../src/terminals/input-queue.js'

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

// 셸은 "명령1\r명령2\r"를 한 번에 받으면 뒤 명령을 실행하지 않는다. Enter로 끝난 입력 뒤는 따로 보낸다.
test('Enter로 끝난 입력과 그 뒤 입력은 합치지 않는다', async () => {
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
