// 숨은 페이지가 계속 동작하는지, 메모리를 얼마나 쓰는지 본다.
import { app, BrowserWindow } from 'electron'
import { execFileSync } from 'node:child_process'
import { startFixtures } from './fixtures.mjs'
import { check, info, openPage, runProbe, sleep, waitFor, withTimeout } from './harness.mjs'

const front = () => execFileSync('lsappinfo', ['front'], { encoding: 'utf8' }).trim()

async function click(page, selector) {
  const { result } = await page.cdp('Runtime.evaluate', {
    expression: `(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`,
    returnByValue: true,
  })
  const at = { ...result.value, button: 'left', clickCount: 1 }
  await page.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...at })
  await page.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at })
}

// 한 항목이 멈춰도 나머지를 잰다.
async function attempt(name, fn) {
  try {
    const r = await fn()
    check(name, r.ok, r.info)
  } catch (e) {
    check(name, false, e.message)
  }
}

async function background(host, f) {
  f.reset()
  const focusedBefore = front()
  const page = await openPage({ partition: `bg-${host}`, host, url: `${f.a}/basic` })
  await attempt(`${host}: 클릭`, async () => {
    await click(page, '#save')
    return { ok: await waitFor(() => f.hits('save') === 1), info: `${f.hits('save')}회` }
  })
  await attempt(`${host}: 접근성 트리`, async () => {
    const { nodes } = await page.cdp('Accessibility.getFullAXTree')
    return { ok: nodes.some((n) => n.name?.value === '저장') }
  })
  await attempt(`${host}: 화면 캡처`, async () => {
    const { data } = await page.cdp('Page.captureScreenshot', { format: 'png' })
    const png = Buffer.from(data, 'base64')
    const w = png.readUInt32BE(16)
    const h = png.readUInt32BE(20)
    return { ok: w > 0 && h > 0, info: `${w}x${h}` }
  })
  await attempt(`${host}: 화면 전송`, async () => {
    let frames = 0
    const wc = page.view.webContents
    wc.debugger.on('message', (_e, method, params) => {
      if (method !== 'Page.screencastFrame') return
      frames += 1
      wc.debugger.sendCommand('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {})
    })
    await withTimeout(wc.loadURL(`${f.a}/motion`), 5000, '이동')
    await page.cdp('Page.startScreencast', { format: 'jpeg', quality: 60 })
    await sleep(5000)
    await page.cdp('Page.stopScreencast')
    return { ok: frames >= 5, info: `5초에 ${frames}장` }
  })
  check(`${host}: 포커스 유지`, focusedBefore === front())
  await page.close()
}

async function lifetime(f) {
  f.reset()
  const page = await openPage({ partition: 'life', host: 'window', url: `${f.a}/basic` })
  await page.cdp('Runtime.evaluate', { expression: `document.querySelector('#name').value = '유지'` })
  const parking = new BrowserWindow({ width: 1000, height: 700, show: false })
  parking.contentView.addChildView(page.view)
  page.win.destroy()
  await sleep(500)
  await attempt('창을 닫은 뒤 값 유지', async () => {
    const { result } = await page.cdp('Runtime.evaluate', { expression: `document.querySelector('#name').value` })
    return { ok: result.value === '유지' }
  })
  await attempt('창을 닫은 뒤 클릭', async () => {
    await click(page, '#save')
    return { ok: await waitFor(() => f.hits('save') === 1) }
  })
  const pid = page.view.webContents.getOSProcessId()
  parking.contentView.removeChildView(page.view)
  await page.close()
  check('닫으면 렌더러 종료', await waitFor(() => !app.getAppMetrics().some((m) => m.pid === pid)))
  parking.destroy()
}

async function memory(f) {
  const measure = async () => {
    await sleep(10_000)
    const samples = []
    for (let i = 0; i < 3; i += 1) {
      samples.push(app.getAppMetrics().reduce((sum, m) => sum + m.memory.workingSetSize, 0) / 1024)
      await sleep(1000)
    }
    return Math.round(samples.sort((x, y) => x - y)[1])
  }
  const pages = []
  for (const n of [0, 1, 4]) {
    while (pages.length < n)
      pages.push(await openPage({ partition: `mem-${pages.length}`, host: 'hidden-window', url: `${f.a}/basic` }))
    info(`메모리 공간 ${n}개`, `${await measure()}MB, 프로세스 ${app.getAppMetrics().length}개`)
  }
  for (const p of pages) await p.close()
}

runProbe(async () => {
  const f = await startFixtures()
  // 한 프로세스에서 하나씩: none | hidden-window | clear-window | window | lifetime | memory
  const part = process.env.PART
  if (part === 'lifetime') await lifetime(f)
  else if (part === 'memory') await memory(f)
  else await background(part, f)
  await f.close()
})
