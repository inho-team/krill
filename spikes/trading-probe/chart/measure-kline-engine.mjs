// Check for throwaway test C4. Sees whether engine values are drawn even when they come late, change live, and join when more of the past is received.
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
const require = createRequire(new URL('../../../apps/web/package.json', import.meta.url))
const { chromium } = require('@playwright/test')
mkdirSync(new URL('./out/', import.meta.url), { recursive: true })
const shot = (name) => new URL(`./out/${name}.png`, import.meta.url).pathname
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(new URL('./page-kline-engine.html', import.meta.url).href)
await page.waitForFunction(() => window.probe?.ready)
const out = {}
await page.waitForTimeout(100)
out.beforeValues = await page.evaluate(() => window.state())
await page.waitForTimeout(600)
out.afterValues = await page.evaluate(() => window.state())
out.probe = await page.evaluate(() => window.probe)
await page.screenshot({ path: shot('kline-engine-init') })

// Live: change the last candle and its indicator values.
await page.evaluate(() => window.tick(55555, 54321, 77.7))
await page.waitForTimeout(200)
out.afterTick = await page.evaluate(() => window.state())

// Move to the past and receive more.
await page.mouse.move(700, 200)
for (let round = 0; round < 6; round++) {
  await page.evaluate(() => chart.scrollByDistance(40000))
  await page.waitForTimeout(700)
}
out.afterBackward = await page.evaluate(() => window.state())
await page.screenshot({ path: shot('kline-engine-backward') })
out.errors = errors
console.log(JSON.stringify(out, null, 1))
await browser.close()
