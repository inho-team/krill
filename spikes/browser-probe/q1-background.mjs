// Looks at whether hidden pages keep working and how much memory they use.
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

// Measures the rest even if one item hangs.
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
  await attempt(`${host}: click`, async () => {
    await click(page, '#save')
    return { ok: await waitFor(() => f.hits('save') === 1), info: `${f.hits('save')} times` }
  })
  await attempt(`${host}: accessibility tree`, async () => {
    const { nodes } = await page.cdp('Accessibility.getFullAXTree')
    return { ok: nodes.some((n) => n.name?.value === 'Save') }
  })
  await attempt(`${host}: screen capture`, async () => {
    const { data } = await page.cdp('Page.captureScreenshot', { format: 'png' })
    const png = Buffer.from(data, 'base64')
    const w = png.readUInt32BE(16)
    const h = png.readUInt32BE(20)
    return { ok: w > 0 && h > 0, info: `${w}x${h}` }
  })
  await attempt(`${host}: screencast`, async () => {
    let frames = 0
    const wc = page.view.webContents
    wc.debugger.on('message', (_e, method, params) => {
      if (method !== 'Page.screencastFrame') return
      frames += 1
      wc.debugger.sendCommand('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {})
    })
    await withTimeout(wc.loadURL(`${f.a}/motion`), 5000, 'navigation')
    await page.cdp('Page.startScreencast', { format: 'jpeg', quality: 60 })
    await sleep(5000)
    await page.cdp('Page.stopScreencast')
    return { ok: frames >= 5, info: `${frames} frames in 5 seconds` }
  })
  check(`${host}: focus kept`, focusedBefore === front())
  await page.close()
}

async function lifetime(f) {
  f.reset()
  const page = await openPage({ partition: 'life', host: 'window', url: `${f.a}/basic` })
  await page.cdp('Runtime.evaluate', { expression: `document.querySelector('#name').value = 'kept'` })
  const parking = new BrowserWindow({ width: 1000, height: 700, show: false })
  parking.contentView.addChildView(page.view)
  page.win.destroy()
  await sleep(500)
  await attempt('value kept after closing the window', async () => {
    const { result } = await page.cdp('Runtime.evaluate', { expression: `document.querySelector('#name').value` })
    return { ok: result.value === 'kept' }
  })
  await attempt('click after closing the window', async () => {
    await click(page, '#save')
    return { ok: await waitFor(() => f.hits('save') === 1) }
  })
  const pid = page.view.webContents.getOSProcessId()
  parking.contentView.removeChildView(page.view)
  await page.close()
  check('renderer exits on close', await waitFor(() => !app.getAppMetrics().some((m) => m.pid === pid)))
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
    info(`memory, ${n} spaces`, `${await measure()}MB, ${app.getAppMetrics().length} processes`)
  }
  for (const p of pages) await p.close()
}

runProbe(async () => {
  const f = await startFixtures()
  // One at a time in one process: none | hidden-window | clear-window | window | lifetime | memory
  const part = process.env.PART
  if (part === 'lifetime') await lifetime(f)
  else if (part === 'memory') await memory(f)
  else await background(part, f)
  await f.close()
})
