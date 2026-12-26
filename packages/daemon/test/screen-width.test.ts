import { expect, test } from 'vitest'
import { Screen } from '../src/screen.js'

/** The column of the cursor position queried right after writing the text. */
async function column(text: string): Promise<number> {
  const screen = new Screen(40, 5)
  const replies: string[] = []
  screen.answer((d) => replies.push(d))
  screen.write(Buffer.from(`${text}\x1b[6n`))
  await expect.poll(() => replies.length).toBe(1)
  return Number(/;(\d+)R$/.exec(replies[0]!)![1])
}

test('measures emoji and Korean characters as two columns, and counts emoji joined with ZWJ as one character', async () => {
  expect(await column('ab')).toBe(3)
  expect(await column('한')).toBe(3)
  expect(await column('🚀')).toBe(3)
  expect(await column('🧪')).toBe(3)
  expect(await column('👩‍💻')).toBe(3)
})
