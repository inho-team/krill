import { expect, test } from 'vitest'
import { pageKey } from '../src/browser-keys.js'

const none = { meta: false, control: false, alt: false, shift: false }
test.each([
  ['KeyF', { meta: true }, 'find'],
  ['KeyL', { meta: true }, 'address'],
  ['KeyY', { meta: true }, 'history'],
  ['KeyH', { meta: true }, undefined],
  ['BracketLeft', { meta: true }, 'back'],
  ['BracketRight', { meta: true }, 'forward'],
  ['KeyR', { meta: true, shift: true }, 'hardReload'],
  ['KeyR', { meta: true }, undefined],
  ['Equal', { meta: true, shift: true }, 'zoomIn'],
  ['Minus', { meta: true }, 'zoomOut'],
  ['Digit0', { meta: true }, 'zoomReset'],
  ['KeyI', { meta: true, alt: true }, 'devtools'],
  ['KeyF', { control: true }, undefined],
  ['ArrowLeft', { alt: true }, undefined],
] as const)('Mac: %s %o → %s', (code, mods, key) => {
  expect(pageKey({ code, ...none, ...mods }, true)).toBe(key)
})
test.each([
  ['KeyF', { control: true }, 'find'],
  ['KeyH', { control: true }, 'history'],
  ['ArrowLeft', { alt: true }, 'back'],
  ['ArrowRight', { alt: true }, 'forward'],
  // AltGr arrives as Ctrl+Alt.
  ['KeyF', { control: true, alt: true }, undefined],
] as const)('Windows: %s %o → %s', (code, mods, key) => {
  expect(pageKey({ code, ...none, ...mods }, false)).toBe(key)
})
