import { expect, test } from 'vitest'
import { PageDriver } from '../src/index.js'
import { page } from './fake-page.js'

const info = (secret = false) => ({
  'Runtime.callFunctionOn': () => ({
    result: { value: { url: 'https://a.example/', selector: '#b', html: '<button>', styles: {}, secret } },
  }),
  'Page.getLayoutMetrics': () => ({
    cssLayoutViewport: { pageX: 0, pageY: 100, clientWidth: 400, clientHeight: 800 },
    cssVisualViewport: { clientWidth: 400, zoom: 1.5 },
  }),
  'DOM.getNodeForLocation': () => ({ backendNodeId: 5 }),
  'Page.captureScreenshot': () => ({ data: 'aW1n' }),
})

test('누른 비율의 자리에서 요소를 찾고, 문서의 자리와 확대에 맞춰 찍는다', async () => {
  const p = page(info())
  const d = await PageDriver.attach(p.cdp, { who: 'remote' })
  expect(await d.pickAt({ x: 0.5, y: 0.25 })).toMatchObject({ selector: '#b', ref: 'f:5', image: 'aW1n' })
  const of = (m: string) => p.sent.filter((s) => s.method === m).map((s) => s.params)
  expect(of('DOM.getNodeForLocation')).toEqual([{ x: 200, y: 300 }])
  expect(of('Page.captureScreenshot')).toEqual([
    { format: 'png', clip: { x: 15, y: 165, width: 75, height: 30, scale: 1 } },
  ])
  expect(of('Input.dispatchMouseEvent')).toEqual([])
})

test('비밀 값이 보이는 자리는 찍지 않고, 요소가 없으면 주지 않는다', async () => {
  const p = page(info(true))
  const d = await PageDriver.attach(p.cdp, { who: 'remote' })
  const got = await d.pickAt({ x: 0, y: 0 })
  expect(got).toMatchObject({ secret: true })
  expect(got).not.toHaveProperty('image')
  expect(p.sent.some((s) => s.method === 'Page.captureScreenshot')).toBe(false)

  const none = page({ ...info(), 'DOM.getNodeForLocation': () => Promise.reject(new Error('No node')) })
  expect(await (await PageDriver.attach(none.cdp, { who: 'remote' })).pickAt({ x: 0, y: 0 })).toBeUndefined()
})
