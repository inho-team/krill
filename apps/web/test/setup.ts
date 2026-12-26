import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => cleanup())

// jsdom 기본 폭(1024)은 서랍 배치라, 시험의 기본을 데스크톱 시안 폭으로 둔다.
window.innerWidth = 1440

// jsdom에는 matchMedia가 없다. 마우스를 쓰는 화면으로 둔다(시험마다 stubGlobal로 바꿀 수 있다).
window.matchMedia ??= (media) =>
  ({ media, matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList

// jsdom has no CSS.escape. The select uses it to find options.
globalThis.CSS ??= {} as typeof CSS
CSS.escape ??= (s: string) => s.replace(/[^\w-]/g, (c) => `\\${c.codePointAt(0)!.toString(16)} `)
