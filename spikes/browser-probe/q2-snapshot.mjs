// 페이지 읽기, 요소 번호, 읽기 전용 evaluate를 본다.
import { startFixtures } from './fixtures.mjs'
import { check, info, openPage, runProbe, sleep, waitFor } from './harness.mjs'
import { attachFrames, clickRef, snapshot } from './snapshot.mjs'

async function reading(f) {
  const page = await openPage({ partition: 'read', host: 'clear-window', url: `${f.a}/frames` })
  await attachFrames(page)
  await sleep(500)
  const first = await snapshot(page)
  const second = await snapshot(page)
  const refFor = (id) => {
    const dup = /^dup-(\d)$/.exec(id)
    const found = [...first.refs.values()].filter((r) => r.name === (dup ? 'dup' : id))
    return found[dup ? Number(dup[1]) - 1 : 0]
  }
  const ids = ['top', 'same-frame', 'cross-frame', 'cross-frame-2', 'shadow', 'dup-1', 'dup-2', 'below-fold']
  info('노드 번호', ids.map((id) => `${id}=${refFor(id)?.backendNodeId}`).join(' '))
  check('다른 프레임의 번호가 겹침', refFor('cross-frame')?.backendNodeId === refFor('cross-frame-2')?.backendNodeId)
  for (const id of ids) {
    try {
      await clickRef(page, refFor(id))
      await waitFor(() => f.hits(id) > 0, 1500)
      check(`클릭 ${id}`, f.hits(id) === 1, `${f.hits(id)}회`)
    } catch (e) {
      check(`클릭 ${id}`, false, e.message)
    }
  }
  check('두 번 읽어도 같음', first.text === second.text)
  check('비밀번호 가림', !first.text.includes('secret-probe'))
  await page.close()
}

async function bigAndStale(f) {
  const page = await openPage({ partition: 'big', host: 'clear-window', url: `${f.a}/big` })
  await attachFrames(page)
  const times = []
  let big
  for (let i = 0; i < 5; i += 1) {
    const t = performance.now()
    big = await snapshot(page)
    times.push(performance.now() - t)
  }
  const median = times.sort((x, y) => x - y)[2]
  check('1,000개 찾음', big.refs.size === 1000, `${big.refs.size}개`)
  check('1,000개 1초 이내', median < 1000, `${Math.round(median)}ms`)
  const wc = page.view.webContents
  await wc.loadURL(`${f.a}/reload`)
  const old = [...(await snapshot(page)).refs.values()][0]
  await wc.loadURL(`${f.a}/reload`)
  const error = await clickRef(page, old).catch((e) => e)
  await sleep(300)
  check('바뀐 문서', error?.code === 'stale_ref' && f.hits('after-reload') === 0)
  const gone = [...(await snapshot(page)).refs.values()][0]
  await page.cdp('Runtime.evaluate', { expression: `document.querySelector('button').remove()` })
  check('사라진 요소', (await clickRef(page, gone).catch((e) => e))?.code === 'stale_ref')
  await page.close()
}

async function readOnlyEvaluate(f) {
  const page = await openPage({ partition: 'eval', host: 'clear-window', url: `${f.a}/basic` })
  const run = (expression, throwOnSideEffect) =>
    page.cdp('Runtime.evaluate', { expression, throwOnSideEffect, returnByValue: true })
  for (const code of [
    `setTimeout(() => {}, 0)`,
    `document.addEventListener('input', () => {})`,
    `fetch('/hit?id=eval')`,
    `document.title = 'x'`,
    `localStorage.setItem('x', '1')`,
    `document.querySelector('#save').click()`,
    `window.leak = 1`,
  ])
    check(`거절 ${code}`, Boolean((await run(code, true)).exceptionDetails))
  await sleep(300)
  const after = (await run(`[document.title, localStorage.getItem('x'), typeof window.leak].join()`, false)).result.value
  const doc = (await page.cdp('Runtime.evaluate', { expression: 'document' })).result.objectId
  const { listeners } = await page.cdp('DOMDebugger.getEventListeners', { objectId: doc })
  check('거절된 코드의 흔적 없음', after === '시험,,undefined' && listeners.length === 0 && f.hits('eval') + f.hits('save') === 0, after)
  for (const code of [
    `document.title`,
    `document.querySelectorAll('button').length`,
    `[...document.querySelectorAll('button')].map((b) => b.textContent)`,
    `getComputedStyle(document.body).color`,
    `document.body.innerText`,
    `document.querySelector('#save').getBoundingClientRect().width`,
  ]) {
    const r = await run(code, true)
    check(`허용 ${code}`, !r.exceptionDetails, JSON.stringify(r.result.value) ?? r.exceptionDetails?.exception?.description)
  }
  await page.close()
}

runProbe(async () => {
  const f = await startFixtures()
  await { reading, big: bigAndStale, evaluate: readOnlyEvaluate }[process.env.PART](f)
  await f.close()
})
