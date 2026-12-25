// 버리는 시험 C4의 확인. 엔진 값이 늦게 와도 그려지는지, 실시간으로 바뀌는지, 과거를 더 받을 때 이어 붙는지 본다.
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

// 실시간: 마지막 캔들과 그 지표 값을 바꾼다.
await page.evaluate(() => window.tick(55555, 54321, 77.7))
await page.waitForTimeout(200)
out.afterTick = await page.evaluate(() => window.state())

// 과거로 옮겨 더 받는다.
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
