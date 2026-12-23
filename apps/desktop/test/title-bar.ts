import type { Page } from '@playwright/test'
import { expect } from 'vitest'

/** 제목 줄이 없고, 맨 위를 끌 수 있고, selectors가 창 단추와 겹치지 않으며 눌리는지 본다. */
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
  // 맥의 제목 줄은 28px, Windows는 30px 남짓이다. Windows 창 테두리는 남는다.
  expect(got.frame).toBeLessThan(20)
  expect(got.free).toBe(true)
  expect(got.strip).toEqual(['drag', '40px'])
  for (const i of got.items) {
    expect(i, i.name).toMatchObject({ clear: true })
    if (i.button) expect(i.region, i.name).toBe('no-drag')
  }
}
