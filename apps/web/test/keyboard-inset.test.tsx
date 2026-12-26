import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { shouldShowKeys } from '../src/mobile/layout.js'
import { MobileApp } from '../src/mobile/MobileApp.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

/** A visualViewport for tests. Only height shrinks when the keyboard opens. */
class Viewport extends EventTarget {
  height = window.innerHeight
  offsetTop = 0
  scale = 1
  set(over: Partial<Pick<Viewport, 'height' | 'offsetTop' | 'scale'>>) {
    act(() => {
      Object.assign(this, over)
      this.dispatchEvent(new Event('resize'))
    })
  }
}
let vv: Viewport
beforeEach(() => {
  vv = new Viewport()
  vi.stubGlobal('visualViewport', vv)
})
afterEach(() => vi.unstubAllGlobals())

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const root = () => document.querySelector('.kr') as HTMLElement

async function rig(kind: 'wide' | 'phone') {
  const store = createPitterStore(fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } }).client)
  render(
    <I18nProvider lang="en">
      {kind === 'wide' ? (
        <App store={store} version="0" renderTab={() => null} />
      ) : (
        <MobileApp store={store} who={{ kind: 'local' }} lang="en" onLang={() => {}} renderTab={() => null} />
      )}
    </I18nProvider>,
  )
  await flush()
}

test.each(['wide', 'phone'] as const)(
  '%s: the app shrinks by what the keyboard covers and returns when it closes',
  async (kind) => {
    await rig(kind)
    expect(root().style.height).toBe('100dvh')
    vv.set({ height: window.innerHeight - 300 })
    expect(root().style.height).toBe('calc(100dvh - 300px)')
    vv.set({ height: window.innerHeight })
    expect(root().style.height).toBe('100dvh')
  },
)

test('pinch zoom is not taken for a keyboard', async () => {
  await rig('wide')
  vv.set({ height: window.innerHeight / 2, scale: 2, offsetTop: 40 })
  expect(root().style.height).toBe('100dvh')
})

test('the shortcut row is on phone screens and on touch screens of registered devices', () => {
  expect(shouldShowKeys({ kind: 'device' }, true, false)).toBe(true)
  expect(shouldShowKeys({ kind: 'device' }, false, true)).toBe(true)
  expect(shouldShowKeys({ kind: 'device' }, false, false)).toBe(false)
  expect(shouldShowKeys({ kind: 'local' }, false, true)).toBe(false)
  expect(shouldShowKeys({ kind: 'local' }, true, false)).toBe(true)
})
