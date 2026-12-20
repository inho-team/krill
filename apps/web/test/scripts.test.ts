import { expect, test } from 'vitest'
import pkg from '../package.json' with { type: 'json' }

// Windows에서는 pnpm이 명령을 cmd.exe로 실행해 이 경로가 없다.
test('package.json의 명령은 /dev/null을 쓰지 않는다', () => {
  expect(Object.values(pkg.scripts).filter((s) => s.includes('/dev/null'))).toEqual([])
})
