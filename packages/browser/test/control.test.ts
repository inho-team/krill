import { setTimeout as sleep } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { ActionError, PageDriver } from '../src/index.js'
import { page, type Sent } from './fake-page.js'

const live = () => new AbortController().signal
const taken = new ActionError('user_in_control', 'The user took over.')
const inputs = (sent: Sent[]) => sent.filter((s) => s.method.startsWith('Input.dispatch'))

test('after a stop, sends no more commands and reports the reason as it is', async () => {
  const p = page()
  const d = await PageDriver.attach(p.cdp)
  const stop = new AbortController()
  const going = d.run({ do: 'waitForText', text: 'missing text' }, stop.signal)
  await sleep(250)
  stop.abort(taken)
  const before = p.sent.length
  await expect(going).rejects.toBe(taken)
  await sleep(400)
  expect(p.sent.length).toBe(before)
  await expect(d.run({ do: 'click', target: 'loc=css:#x' }, stop.signal)).rejects.toBe(taken)
  expect(p.sent.length).toBe(before)
})

test('when stopped while pressed, releases outside the screen so that it does not become a click', async () => {
  const stop = new AbortController()
  const p = page({
    'Input.dispatchMouseEvent': (e: { type: string }) => {
      if (e.type === 'mousePressed') stop.abort(taken)
      return {}
    },
  })
  const d = await PageDriver.attach(p.cdp)
  await expect(d.run({ do: 'click', target: 'loc=role:button[name=Save]' }, stop.signal)).rejects.toBe(taken)
  await sleep(20)
  const all = inputs(p.sent).map((s) => s.params)
  expect(all.map((e) => e.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
  expect(all[1]).toMatchObject({ x: 15, y: 15 })
  expect(all[2]).toMatchObject({ x: -1, y: -1 })
})

test('after control returns, old refs cannot be used and the same numbers are not used again', async () => {
  const p = page()
  const d = await PageDriver.attach(p.cdp)
  const read = async () => String((await d.run({ do: 'snapshot' }, live())).receipt.value)
  expect(await read()).toContain('[ref=1]')
  await d.control('user')
  await d.control('agent')
  await expect(d.run({ do: 'click', target: '@1' }, live())).rejects.toMatchObject({ code: 'stale_ref' })
  expect(await read()).toContain('[ref=2]')
})

test('releases the interception while the user is in control, and sets it again when control returns', async () => {
  const p = page()
  const d = await PageDriver.attach(p.cdp)
  await d.run({ do: 'snapshot' }, live())
  const last = (m: string) => p.sent.filter((s) => s.method === m).at(-1)!.params
  expect(last('Page.setInterceptFileChooserDialog')).toEqual({ enabled: true })
  const guard = last('Page.addScriptToEvaluateOnNewDocument').source
  await d.control('user')
  expect(last('Page.setInterceptFileChooserDialog')).toEqual({ enabled: false })
  expect(p.sent.some((s) => s.method === 'Page.removeScriptToEvaluateOnNewDocument')).toBe(true)
  expect(last('Page.addScriptToEvaluateOnNewDocument').source).not.toBe(guard)
  await d.control('agent')
  expect(last('Page.setInterceptFileChooserDialog')).toEqual({ enabled: true })
  expect(last('Page.addScriptToEvaluateOnNewDocument').source).toBe(guard)
})

test('asks the user about a dialog that opens while the user is in control, and one that was open when taking over', async () => {
  const p = page()
  const asked: string[] = []
  const d = await PageDriver.attach(p.cdp, {
    onDialog: async (x) => {
      asked.push(`${x.type} ${x.message}`)
      return x.type === 'confirm'
    },
  })
  await d.run({ do: 'snapshot' }, live())
  p.emit('Page.javascriptDialogOpening', { type: 'alert', message: 'first' })
  await sleep(10)
  expect(asked).toEqual([])
  await d.control('user')
  await sleep(10)
  p.emit('Page.javascriptDialogClosed', {})
  p.emit('Page.javascriptDialogOpening', { type: 'confirm', message: 'second' })
  await sleep(10)
  expect(asked).toEqual(['alert first', 'confirm second'])
  const answers = p.sent.filter((s) => s.method === 'Page.handleJavaScriptDialog').map((s) => s.params)
  expect(answers).toEqual([{ accept: false }, { accept: true }])
})

test('a brief failure to capture does not report an opened page as failed', async () => {
  const open = async (fails: number, action: Parameters<PageDriver['run']>[0]) => {
    let shots = 0
    const p = page({
      'Page.navigate': () => ({ frameId: 'f' }),
      'Page.captureScreenshot': () => {
        if (++shots <= fails) throw new Error('Unable to capture screenshot')
        return { data: 'image' }
      },
      'Page.reload': () => {
        setTimeout(() => {
          p.emit('Page.frameNavigated', { frame: { id: 'f', loaderId: 'l2', url: 'https://a.example/' } })
          p.emit('Page.domContentEventFired', {})
          p.emit('Page.loadEventFired', {})
          p.emit('Page.frameStoppedLoading', { frameId: 'f' })
        }, 5)
        return {}
      },
    })
    const d = await PageDriver.attach(p.cdp)
    const r = await d.run(action, live())
    return { shots, value: r.receipt.value }
  }
  expect(await open(1, { do: 'reload' })).toMatchObject({ shots: 2 })
  // Even if the capture never succeeds, the page did open.
  await open(99, { do: 'reload' })
  expect(await open(1, { do: 'screenshot' })).toEqual({ shots: 2, value: 'image' })
  await expect(open(99, { do: 'screenshot' })).rejects.toThrow('Unable to capture screenshot')
})
