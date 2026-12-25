// 버리는 시험 C1의 측정. 저장소에 이미 있는 Playwright로 page.html을 열어 잰다(서버를 띄우지 않는다).
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
const require = createRequire(new URL('../../../apps/web/package.json', import.meta.url))
const { chromium, webkit, devices } = require('@playwright/test')

const url = (n) => new URL(`./page.html?n=${n}`, import.meta.url).href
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
  const probe = await page.evaluate(() => window.probe)
  const scroll = await page.evaluate(() => window.scrollProbe())

  // 마우스로 끌기
  await page.evaluate(() => (window.stopWatch = window.frameWatch()))
  await page.mouse.move(900, 300)
  await page.mouse.down()
  for (let i = 0; i < 120; i++) await page.mouse.move(900 - i * 5, 300)
  await page.mouse.up()
  const drag = await page.evaluate(() => window.stopWatch())

  // 휠로 축소해 보이는 캔들 수를 늘린 뒤 다시 옮긴다(한 화면에 많이 그릴 때).
  await page.mouse.move(700, 300)
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 400)
  await page.waitForTimeout(300)
  const barsZoomedOut = await page.evaluate(() => window.visibleBars())
  const scrollZoomedOut = await page.evaluate(() => window.scrollProbe())

  // 추세선: 두 번 눌러 긋고, 축소·이동 뒤에도 같은 (시간, 가격)에 붙어 있는지 본다.
  await page.evaluate(() => { chart.timeScale().scrollToPosition(0, false); chart.timeScale().setVisibleLogicalRange({ from: probe.n - 200, to: probe.n }) })
  await page.waitForTimeout(200)
  await page.mouse.click(400, 250)
  // 0.5초 안의 두 번째 클릭은 라이브러리가 더블클릭으로 보고 click을 내지 않는다.
  await page.waitForTimeout(700)
  await page.mouse.click(900, 300)
  await page.waitForTimeout(200)
  const before = await page.evaluate(() => lines[0] && { p1: lines[0].p1, p2: lines[0].p2, at: lines[0].last })
  await page.screenshot({ path: shot(`desktop-${n}-line`) })
  await page.evaluate(() => chart.timeScale().setVisibleLogicalRange({ from: probe.n - 600, to: probe.n - 50 }))
  await page.waitForTimeout(200)
  const after = await page.evaluate(() => {
    const l = lines[0]
    const ts = chart.timeScale()
    return l && { p1: l.p1, p2: l.p2, at: l.last, expectX1: ts.timeToCoordinate(l.p1.time) }
  })
  const line = before && after && {
    drawn: true,
    anchorKept: before.p1.time === after.p1.time && before.p1.price === after.p1.price,
    movedOnScreen: before.at.x1 !== after.at.x1,
    followsTime: after.at.x1 === after.expectX1,
  }
  await page.screenshot({ path: shot(`desktop-${n}-zoomed`) })
  results.push({ where: 'chromium 1440x900@2x', ...probe, scroll, drag, barsZoomedOut, scrollZoomedOut, line: line ?? { drawn: false }, errors })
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
  const probe = await page.evaluate(() => window.probe)
  const scroll = await page.evaluate(() => window.scrollProbe())
  const out = { where: `${name} iPhone 15`, ...probe, scroll, errors }
  if (name === 'chromium') {
    // 손가락 하나로 끌기, 둘로 벌리기(CDP 터치). 보이는 캔들 수가 바뀌는지로 판단한다.
    const cdp = await ctx.newCDPSession(page)
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) })
    const range = () => page.evaluate(() => { const r = chart.timeScale().getVisibleLogicalRange(); return [Math.round(r.from), Math.round(r.to)] })
    const r0 = await range()
    await touch('touchStart', [[300, 300]])
    for (let i = 1; i <= 20; i++) await touch('touchMove', [[300 - i * 8, 300]])
    await touch('touchEnd', [])
    await page.waitForTimeout(600)
    const r1 = await range()
    await touch('touchStart', [[150, 300], [250, 300]])
    for (let i = 1; i <= 20; i++) await touch('touchMove', [[150 - i * 4, 300], [250 + i * 4, 300]])
    await touch('touchEnd', [])
    await page.waitForTimeout(600)
    const r2 = await range()
    out.touch = { start: r0, afterDrag: r1, afterPinch: r2, dragMoved: r0[0] !== r1[0], pinchZoomed: r2[1] - r2[0] !== r1[1] - r1[0] }
  }
  await page.screenshot({ path: shot(`phone-${name}-${n}`) })
  results.push(out)
  await browser.close()
}

for (const n of [50_000, 200_000]) await desktop(n)
await phone(chromium, 'chromium', 50_000)
await phone(webkit, 'webkit', 50_000)
console.log(JSON.stringify(results, null, 2))
