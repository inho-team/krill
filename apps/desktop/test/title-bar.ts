import type { Page } from '@playwright/test'
import { expect } from 'vitest'

/** Checks that there is no title bar, the top can be dragged, and selectors do not overlap the window buttons and can be clicked. */
export async function expectNoTitleBar(win: Page, selectors: string[]): Promise<void> {
  const got = await win.evaluate((names) => {
    const region = (el: Element, pseudo?: string) => getComputedStyle(el, pseudo).getPropertyValue('-webkit-app-region')
    const probe = document.createElement('div')
    probe.style.cssText =
      'position:fixed;left:env(titlebar-area-x,-1px);width:env(titlebar-area-width,0px);height:env(titlebar-area-height,0px)'
    document.body.append(probe)
    const free = probe.getBoundingClientRect()
    probe.remove()
    return {
      frame: outerHeight - innerHeight,
      free: free.width > 0 && free.width < innerWidth && free.height === 40,
      strip: [region(document.body, '::before'), getComputedStyle(document.body, '::before').height],
      items: names.map((name) => {
        const el = document.querySelector(name)!
        const r = el.getBoundingClientRect()
        return {
          name,
          clear: r.top >= free.height || (r.left >= free.left && r.right <= free.right),
          button: el.matches('button,input'),
          region: region(el),
        }
      }),
    }
  }, selectors)
  // The title bar is 28px on a Mac and a little over 30px on Windows. The Windows window border remains.
  expect(got.frame).toBeLessThan(20)
  expect(got.free).toBe(true)
  expect(got.strip).toEqual(['drag', '40px'])
  for (const i of got.items) {
    expect(i, i.name).toMatchObject({ clear: true })
    if (i.button) expect(i.region, i.name).toBe('no-drag')
  }
}
