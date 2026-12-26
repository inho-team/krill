// Throwaway test C3: frame intervals are tied to the refresh rate, so measure the time the main thread really worked when opening and moving (CDP Performance).
import { createRequire } from 'node:module'
const require = createRequire(new URL('../../../apps/web/package.json', import.meta.url))
const { chromium } = require('@playwright/test')
const rows = []
for (const file of ['page.html', 'page-kline.html'])
  for (const n of [50_000, 200_000]) {
    const browser = await chromium.launch()
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    const task = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value * 1000
    const heap = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'JSHeapUsedSize').value / 1e6
    await page.goto(new URL(`./${file}?n=${n}`, import.meta.url).href)
    await page.waitForFunction(() => window.probe?.ready)
    await page.waitForTimeout(1500)
    const open = await task()
    await page.evaluate(() => window.scrollProbe(240))
    const scrolled = await task()
    await page.mouse.move(700, 200)
    for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 400)
    await page.waitForTimeout(500)
    const z0 = await task()
    const bars = await page.evaluate(() => window.visibleBars())
    await page.evaluate(() => window.scrollProbe(240))
    const z1 = await task()
    rows.push({ file, n, openMs: Math.round(open), perFrameMs: +((scrolled - open) / 240).toFixed(2), zoomedOutBars: bars, zoomedOutPerFrameMs: +((z1 - z0) / 240).toFixed(2), heapMb: Math.round(await heap()) })
    await browser.close()
  }
console.table(rows)
