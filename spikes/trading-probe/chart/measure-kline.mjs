// Measurement for throwaway test C2. Measures KLineChart under the same conditions as measure.mjs.
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
const require = createRequire(new URL('../../../apps/web/package.json', import.meta.url))
const { chromium, webkit, devices } = require('@playwright/test')
const url = (n) => new URL(`./page-kline.html?n=${n}`, import.meta.url).href
mkdirSync(new URL('./out/', import.meta.url), { recursive: true })
const shot = (name) => new URL(`./out/${name}.png`, import.meta.url).pathname
const results = []

async function desktop(n) {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(url(n))
  await page.waitForFunction(() => window.probe?.ready)
  await page.waitForTimeout(300)
  const probe = await page.evaluate(() => window.probe)
  const scroll = await page.evaluate(() => window.scrollProbe())
  await page.mouse.move(700, 200)
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 400)
  await page.waitForTimeout(300)
  const barsZoomedOut = await page.evaluate(() => window.visibleBars())
  const scrollZoomedOut = await page.evaluate(() => window.scrollProbe())

  // Built-in trend line (segment): enter the drawing state and press twice to draw. See whether it is at the same (time, price) after moving.
  await page.evaluate(() => chart.createOverlay('segment'))
  await page.mouse.move(400, 150)
  await page.mouse.click(400, 150)
  await page.waitForTimeout(300)
  await page.mouse.move(900, 220)
  await page.mouse.click(900, 220)
  await page.waitForTimeout(300)
  const pts = () => page.evaluate(() => chart.getOverlays().map((o) => ({ name: o.name, points: o.points, px: chart.convertToPixel(o.points, { paneId: 'candle_pane' }) })))
  const before = await pts()
  await page.screenshot({ path: shot(`kline-desktop-${n}-line`) })
  await page.evaluate(() => chart.scrollByDistance(-200))
  await page.waitForTimeout(300)
  const after = await pts()
  const b = before[0], a = after[0]
  const line = b?.points?.length === 2 && a
    ? { drawn: true, anchorKept: JSON.stringify(b.points) === JSON.stringify(a.points), movedOnScreen: b.px[0].x !== a.px[0].x }
    : { drawn: false, got: before }
  results.push({ where: 'chromium 1440x900@2x', ...probe, scroll, barsZoomedOut, scrollZoomedOut, line, errors })
  await browser.close()
}

async function phone(engine, name, n) {
  const browser = await engine.launch()
  const ctx = await browser.newContext({ ...devices['iPhone 15'] })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(url(n))
  await page.waitForFunction(() => window.probe?.ready)
  await page.waitForTimeout(300)
  const probe = await page.evaluate(() => window.probe)
  const scroll = await page.evaluate(() => window.scrollProbe())
  const out = { where: `${name} iPhone 15`, ...probe, scroll, errors }
  if (name === 'chromium') {
    const cdp = await ctx.newCDPSession(page)
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) })
    const range = () => page.evaluate(() => { const r = chart.getVisibleRange(); return [r.from, r.to] })
    const r0 = await range()
    await touch('touchStart', [[300, 200]])
    for (let i = 1; i <= 20; i++) await touch('touchMove', [[300 - i * 8, 200]])
    await touch('touchEnd', [])
    await page.waitForTimeout(600)
    const r1 = await range()
    await touch('touchStart', [[150, 200], [250, 200]])
    for (let i = 1; i <= 20; i++) await touch('touchMove', [[150 - i * 4, 200], [250 + i * 4, 200]])
    await touch('touchEnd', [])
    await page.waitForTimeout(600)
    const r2 = await range()
    out.touch = { start: r0, afterDrag: r1, afterPinch: r2, dragMoved: r0[0] !== r1[0], pinchZoomed: r2[1] - r2[0] !== r1[1] - r1[0] }
  }
  await page.screenshot({ path: shot(`kline-phone-${name}-${n}`) })
  results.push(out)
  await browser.close()
}

for (const n of [50_000, 200_000]) await desktop(n)
await phone(chromium, 'chromium', 50_000)
await phone(webkit, 'webkit', 50_000)
console.log(JSON.stringify(results))
