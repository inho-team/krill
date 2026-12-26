import { expect, test } from 'vitest'
import pkg from '../package.json' with { type: 'json' }

// On Windows, pnpm runs commands through cmd.exe, where this path does not exist.
test('commands in package.json do not use /dev/null', () => {
  expect(Object.values(pkg.scripts).filter((s) => s.includes('/dev/null'))).toEqual([])
})
