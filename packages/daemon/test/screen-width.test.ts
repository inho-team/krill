import { expect, test } from 'vitest'
import { Screen } from '../src/screen.js'

/** 글을 쓰고 이어서 물은 커서 위치의 칸. */
async function column(text: string): Promise<number> {
  const screen = new Screen(40, 5)
  const replies: string[] = []
  screen.answer((d) => replies.push(d))
  screen.write(Buffer.from(`${text}\x1b[6n`))
  await expect.poll(() => replies.length).toBe(1)
  return Number(/;(\d+)R$/.exec(replies[0]!)![1])
}

test('이모지와 한글을 두 칸으로 재고, ZWJ로 이은 이모지는 한 글자로 센다', async () => {
  expect(await column('ab')).toBe(3)
  expect(await column('한')).toBe(3)
  expect(await column('🚀')).toBe(3)
  expect(await column('🧪')).toBe(3)
  expect(await column('👩‍💻')).toBe(3)
})
