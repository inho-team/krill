import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserPageAction, CliBrowserAct, CliBrowserResult } from '@pitter/protocol'
import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest'
import { startSite } from './site.js'

// Checks agent actions in the real Chromium of the built app.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
let app: ElectronApplication
let userData: string
let site: Awaited<ReturnType<typeof startSite>>

beforeAll(async () => {
  site = await startSite()
  userData = mkdtempSync(join(tmpdir(), 'krill-browser-test-'))
  app = await electron.launch({
    args: [main],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  // Playwright closes dialogs that have no handler by itself. Leave them alone so we can see whether Pitter answers.
  app.context().on('dialog', () => {})
  const win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
})
afterAll(async () => {
  await app?.close()
  await site?.close()
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
}, 20_000)

type Reply = { ok: CliBrowserResult } | { error: { code: string; message: string } }
/** Opens one space and runs actions like a script. Failures come back as codes. */
async function space(path: string) {
  const { id, run } = await app.evaluate(() => {
    const s = globalThis.pitterAgents.create({ name: 'Test space' })
    return { id: s.id, run: globalThis.pitterAgents.start(s.id).id }
  })
  const send = (input: CliBrowserAct) =>
    app.evaluate(
      (_e, a): Promise<Reply> =>
        globalThis.pitterAgents.act(a.run, a.input).then(
          (ok) => ({ ok }),
          (e: Error & { code?: string }) => ({ error: { code: e.code ?? 'none', message: e.message } }),
        ),
      { run, input },
    )
  const act = async (action: BrowserPageAction, page = 'p1') => {
    const r = await send({ page, action })
    if ('error' in r) throw Object.assign(new Error(`${r.error.code}: ${r.error.message}`), { code: r.error.code })
    return r.ok.receipt
  }
  const fails = async (action: BrowserPageAction) => {
    const r = await send({ page: 'p1', action: { timeout: 600, ...action } as BrowserPageAction })
    if (!('error' in r)) throw new Error(`Expected a failure: ${JSON.stringify(r.ok.receipt)}`)
    return `${r.error.code} ${r.error.message}`
  }
  const close = () => app.evaluate((_e, i) => globalThis.pitterAgents.finish(i).catch(() => {}), id)
  onTestFinished(close)
  const opened = await send({ open: `${site.url}${path}` })
  expect(opened).toMatchObject({ ok: { page: 'p1' } })
  const read = async (o: Partial<Extract<BrowserPageAction, { do: 'snapshot' }>> = {}, page = 'p1') =>
    (await act({ do: 'snapshot', ...o }, page)).value as string
  const title = async (page = 'p1') => (await act({ do: 'evaluate', code: 'document.title' }, page)).value
  const click = (target: string) => act({ do: 'click', target })
  return {
    id,
    send,
    act,
    fails,
    read,
    title,
    click,
    close,
  }
}
const refOf = (text: string, label: string) => {
  const line = text.split('\n').find((l) => l.includes(label))
  const n = /\[ref=(\d+)\]/.exec(line ?? '')?.[1]
  if (!n) throw new Error(`No ref for ${label}:\n${text}`)
  return `@${n}`
}

test('fills in a form and saves it', async () => {
  const s = await space('/form')
  const file = join(userData, '사진.txt')
  writeFileSync(file, 'content')
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=Name]', text: 'krill 새우' })
  await s.act({ do: 'fill', target: 'loc=css:[name=pw]', text: 'hunter2' })
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=Bio]', text: 'first line\nsecond line' })
  await s.act({ do: 'fill', target: 'loc=css:[name=day]', text: '2026-12-31' })
  await s.act({ do: 'select', target: 'loc=css:select', values: ['Paid plan'] })
  await s.act({ do: 'click', target: 'loc=role:checkbox[name=Agree]' })
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=Memo]', text: 'new memo' })
  await s.act({ do: 'upload', target: 'loc=css:[name=file]', paths: [file] })
  const text = await s.read()
  expect(text).toContain('textbox "Name" value="krill 새우"')
  expect(text).toContain('value=(masked)')
  expect(text).not.toContain('hunter2')
  expect(text).toMatch(/textbox "Memo" value="new memo"/)
  expect(text).toMatch(/checkbox "Agree" checked/)
  await s.click('loc=role:button[name=Save]')
  await s.act({ do: 'waitForText', text: 'Saved' })
  const out = (await s.act({ do: 'evaluate', code: 'document.querySelector("#out").textContent' })).value as string
  expect(JSON.parse(out.replace('Saved ', ''))).toEqual([
    ['name', 'krill 새우'],
    ['pw', 'hunter2'],
    ['bio', 'first line\nsecond line'],
    ['day', '2026-12-31'],
    ['plan', 'p'],
    ['ok', 'on'],
    ['file', '사진.txt'],
  ])
  // Filling again replaces the text instead of appending. Empty text clears it.
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=Name]', text: 'two' })
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=Bio]', text: '' })
  expect(
    (await s.act({ do: 'evaluate', code: 'document.forms[0].name.value + "|" + document.forms[0].bio.value' })).value,
  ).toBe('two|')
  expect(await s.fails({ do: 'fill', target: 'loc=css:[name=day]', text: 'tomorrow' })).toMatch(
    /^not_actionable .*2026-12-31/,
  )
  expect(await s.fails({ do: 'select', target: 'loc=css:select', values: ['Missing'] })).toMatch(
    /^not_found .*Free, Paid plan/,
  )
  await s.close()
})

test('reads and clicks things inside iframes, in shadow DOM and off screen', async () => {
  const s = await space('/deep')
  const view = await s.read()
  expect(view).toContain('iframe "Other"')
  expect(view).not.toContain('Far away')
  const text = await s.read({ full: true })
  expect(text.match(/button "Inside"/g)).toHaveLength(2)
  expect(await s.fails({ do: 'click', target: 'loc=role:button[name=Inside]' })).toMatch(/^ambiguous .*@\d+.*@\d+/)
  const [same, other] = text
    .split('\n')
    .filter((l) => l.includes('button "Inside"'))
    .map((l) => `@${/ref=(\d+)/.exec(l)![1]}`)
  await s.click(other!)
  let now = await s.read({ full: true })
  expect(now.match(/Inside pressed true/g)).toHaveLength(1)
  await s.click(same!)
  now = await s.read({ full: true })
  expect(now.match(/Inside pressed true/g)).toHaveLength(2)
  const fields = now
    .split('\n')
    .filter((l) => l.includes('textbox "Innerfield"'))
    .map((l) => `@${/ref=(\d+)/.exec(l)![1]}`)
  for (const [i, f] of fields.entries()) await s.act({ do: 'fill', target: f, text: `text${i}` })
  expect(await s.read({ full: true })).toMatch(/value="text0"[\s\S]*value="text1"/)
  await s.click('loc=css:#sh')
  expect(await s.title()).toBe('Shade pressed')
  await s.click('text=Far away')
  expect(await s.title()).toBe('Far away pressed')
  expect(await s.read({ within: 'loc=css:iframe[title=Same]' })).toMatch(/^iframe "Same"/)
  await s.close()
})

test('says why something cannot be clicked, and waits for things that appear late', async () => {
  const s = await space('/tricky')
  expect(await s.fails({ do: 'click', target: 'loc=role:button[name=Covered]' })).toMatch(/^not_actionable .*div#cover/)
  expect(await s.fails({ do: 'click', target: 'loc=role:button[name=Turned off]' })).toMatch(
    /^not_actionable .*disabled/,
  )
  expect(await s.fails({ do: 'click', target: 'loc=role:button[name=Missing]' })).toMatch(/^not_found/)
  expect(await s.fails({ do: 'click', target: 'loc=css:[[' })).toMatch(/^bad_request/)
  expect(await s.fails({ do: 'waitForText', text: 'never comes' })).toMatch(/^timeout/)
  await s.click('loc=role:button[name=Load]')
  await s.click('loc=role:button[name=Arrived late]')
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=Field]', text: 'abc' })
  expect(await s.title()).toBe('field abc')
  await s.act({ do: 'press', keys: 'Meta+A' })
  await s.act({ do: 'press', keys: 'x' })
  expect(await s.title()).toBe('field x')
  await s.act({ do: 'press', keys: 'Enter' })
  expect(await s.title()).toBe('enter')
  await s.act({ do: 'drag', from: 'text=Drag me', to: 'loc=role:region[name=Dropzone]' })
  expect(await s.read()).toContain('dropped 42')
  await s.close()
})

test('refs from before a navigation are stale_ref, and so are refs of removed elements', async () => {
  const s = await space('/tricky')
  const gone = refOf(await s.read(), 'button "Vanish"')
  await s.click(gone)
  expect(await s.fails({ do: 'click', target: gone })).toMatch(/^stale_ref/)
  const link = refOf(await s.read(), 'link "Go"')
  await s.click(link)
  // The click returns after the navigation ends, so the new document can be read right away.
  expect(await s.title()).toBe('Join')
  expect(await s.fails({ do: 'click', target: link })).toMatch(/^stale_ref/)
  expect(await s.fails({ do: 'click', target: '@999' })).toMatch(/^stale_ref/)
  await s.act({ do: 'back' })
  expect(await s.title()).toBe('Tricky')
  await s.act({ do: 'goto', url: `${site.url}/form#a` })
  await s.act({ do: 'goto', url: `${site.url}/form#b` })
  await s.act({ do: 'waitForURL', url: '/form#b' })
  expect(await s.fails({ do: 'goto', url: 'http://127.0.0.1:59999/' })).toMatch(/^navigation_failed .*REFUSED/)
  await s.close()
})

test('puts dialogs in the result, and other actions fail at once until it is answered', async () => {
  const s = await space('/tricky')
  expect((await s.click('loc=role:button[name=Alert]')).dialog).toEqual({ type: 'alert', message: 'Really?' })
  const at = Date.now()
  expect(await s.fails({ do: 'snapshot' })).toMatch(/^dialog_open .*Really\?/)
  expect(Date.now() - at).toBeLessThan(500)
  await s.act({ do: 'dialog', accept: true })
  expect(await s.title()).toBe('Answered')
  expect((await s.click('loc=role:button[name=Confirm]')).dialog?.type).toBe('confirm')
  await s.act({ do: 'dialog', accept: false })
  expect(await s.title()).toBe('Not deleted')
  expect(await s.fails({ do: 'dialog', accept: true })).toMatch(/^not_found/)
  await s.close()
})

test('opens a new window as a page of the same space and acts in it', async () => {
  const s = await space('/tricky')
  expect((await s.click('loc=role:button[name=New window]')).popups).toEqual(['p2'])
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=Name]', text: 'second' }, 'p2')
  expect(await s.read({}, 'p2')).toContain('value="second"')
  expect(await s.title()).toBe('Tricky')
  await s.close()
})

test('evaluate only reads, and the screen is given as an image', async () => {
  const s = await space('/tricky')
  const run = (code: string) => s.act({ do: 'evaluate', code })
  expect((await run('[...document.querySelectorAll("button")].length')).value).toBeGreaterThan(5)
  expect((await run('({ a: [1, null], b: "text" })')).value).toEqual({ a: [1, null], b: 'text' })
  for (const code of [
    'document.title = "x"',
    'setTimeout(() => 1, 0)',
    'fetch("/x")',
    'document.querySelector("button").click()',
    'window.z = 1',
  ])
    expect(await s.fails({ do: 'evaluate', code })).toMatch(/^script_error .*only for reading/)
  expect(await s.fails({ do: 'evaluate', code: 'nope.x' })).toMatch(/^script_error .*nope is not defined/)
  const size = async (full: boolean) => {
    const png = Buffer.from((await s.act({ do: 'screenshot', full })).value as string, 'base64')
    return [png.subarray(1, 4).toString(), png.length > 1000]
  }
  expect([await size(false), await size(true)]).toEqual([
    ['PNG', true],
    ['PNG', true],
  ])
  await s.close()
})

test('reads 1,000 elements within a second and notes when the text is truncated', async () => {
  const s = await space('/many')
  await s.read({ full: true })
  const at = Date.now()
  const text = await s.read({ full: true, max: 100_000 })
  expect(Date.now() - at).toBeLessThan(1000)
  expect(text.match(/\[ref=/g)).toHaveLength(1000)
  expect(await s.read({ full: true })).toMatch(/… truncated/)
  await s.close()
})

test('leaves the windows, focus and clipboard of the user alone', async () => {
  const s = await space('/tricky')
  const state = () =>
    app.evaluate(({ BrowserWindow, clipboard }) => ({
      windows: BrowserWindow.getAllWindows().length,
      focused: BrowserWindow.getFocusedWindow()?.id ?? null,
      clip: clipboard.readText(),
    }))
  const before = await state()
  expect((await s.act({ do: 'click', target: 'loc=css:input[type=file]' })).notes).toEqual([
    expect.stringContaining('upload'),
  ])
  await s.click('loc=role:button[name=Print]')
  expect(await s.title()).toBe('After print')
  await s.click('loc=role:button[name=Copy]')
  expect(await s.title()).toBe('copy false')
  expect(await s.fails({ do: 'press', keys: 'Meta+C' })).toMatch(/^bad_request/)
  expect(await state()).toEqual(before)
  await s.close()
})

test('four spaces moving at the same time do not mix', async () => {
  const all = await Promise.all([0, 1, 2, 3].map(() => space('/form')))
  await Promise.all(
    all.map(async (s, i) => {
      await s.act({ do: 'fill', target: 'loc=role:textbox[name=Name]', text: `person${i}` })
      await s.click('loc=role:button[name=Save]')
      await s.act({ do: 'waitForText', text: 'Saved' })
    }),
  )
  for (const [i, s] of all.entries()) {
    const text = await s.read()
    expect(text).toContain(`"person${i}"`)
    expect(text.match(/person\d/g)!.every((x) => x === `person${i}`)).toBe(true)
  }
  // The transparent window is hidden and reused, not destroyed. Destroying it while a space closes can rarely crash the app.
  const stage = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .filter((w) => w.getTitle() === 'Pitter browser')
        .map((w) => ({ id: w.id, visible: w.isVisible(), pages: w.contentView.children.length })),
    )
  const [used] = await stage()
  expect(used!.visible).toBe(true)
  await Promise.all(all.map((s) => s.close()))
  await expect.poll(stage).toEqual([{ ...used, visible: false, pages: 0 }])
  const next = await space('/form')
  expect(await stage()).toEqual([{ ...used, pages: 1 }])
  await next.close()
})

/** Runs the pitter command with a Node separate from the app, like the installed command. */
async function krill(argv: string[], script = '') {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../out/cli/pitter.mjs', import.meta.url)), ...argv], {
    env: { ...process.env, PITTER_USER_DATA: userData },
    cwd: userData,
  })
  let out = ''
  let err = ''
  child.stdout.on('data', (d) => (out += d))
  child.stderr.on('data', (d) => (err += d))
  child.stdin.end(script)
  const code = await new Promise((done) => child.on('close', done))
  return { code, out, err }
}

test('two krill commands save forms at the same time in their own spaces', async () => {
  const job = async (who: string) => {
    const made = await krill(['browser', 'create', '--name', who])
    expect(made).toMatchObject({ code: 0, err: '' })
    const id = /sp_\S+/.exec(made.out)![0]
    const ran = await krill(
      ['browser', 'run', id],
      `const { basename } = await import('node:path')
const page = await space.newPage('${site.url}/form')
const ref = /textbox "Name".*\\[ref=(\\d+)\\]/.exec(await page.snapshot())[1]
await page.fill('@' + ref, '${who}')
await page.click('loc=role:button[name=Save]')
await page.waitForText('Saved')
console.log(basename(await page.screenshot({ path: '${who}.png' })), await page.evaluate((q) => document.querySelector(q).textContent, '#out'))`,
    )
    expect(ran.err).toBe('')
    expect(ran.code).toBe(0)
    expect(ran.out).toContain(`${who}.png Saved [["name","${who}"]`)
    expect(ran.out).toContain(`[${id} "${who}" agent: p1 `)
    // The next run continues with the same page.
    const again = await krill(
      ['browser', 'run', id],
      `console.log(await space.page('p1').evaluate('document.forms[0].name.value'))`,
    )
    expect(again.out.split('\n')[0]).toBe(who)
    expect(await krill(['browser', 'finish', id])).toMatchObject({ code: 0, out: `Finished: ${id}\n` })
  }
  await Promise.all([job('one'), job('two')])
})

test('frees the space right away when a running pitter command dies', async () => {
  const id = /sp_\S+/.exec((await krill(['browser', 'create', '--name', 'dying'])).out)![0]
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../out/cli/pitter.mjs', import.meta.url)), 'browser', 'run', id],
    {
      env: { ...process.env, PITTER_USER_DATA: userData },
    },
  )
  child.stdin.end(`console.log('started'); await new Promise((r) => setTimeout(r, 60_000))`)
  await new Promise((ok) => child.stdout.once('data', ok))
  expect((await krill(['browser', 'run', id], '1')).err).toContain('is running in this space')
  child.kill('SIGKILL')
  await expect.poll(async () => (await krill(['browser', 'run', id], '1')).code, { timeout: 5000 }).toBe(0)
  await krill(['browser', 'finish', id])
})

test('shows a space made by an agent in the Pitter screen and ends it', async () => {
  const s = await space('/form')
  const win = await app.firstWindow()
  expect(await win.getByRole('img', { name: 'Form' }).count()).toBe(0)
  await win
    .locator('.rail')
    .getByRole('button', { name: /^(채널|Channels)$/ })
    .click()
  await win
    .getByRole('group', { name: /브라우저 공간|Browser spaces/ })
    .getByText('Test space')
    .click()
  const pane = win.getByRole('region', { name: 'Test space' })
  const img = pane.getByRole('img')
  await img.waitFor()
  const size = await img.evaluate((c: HTMLCanvasElement) => c.width / c.height)
  expect(size).toBeCloseTo(1280 / 800, 1)
  // An action changes the picture and shows where it clicked.
  const drawn = () => img.evaluate((c: HTMLCanvasElement) => c.toDataURL())
  const before = await drawn()
  await s.act({ do: 'fill', target: 'loc=role:textbox[name=Name]', text: 'visible text' })
  await s.click('loc=role:button[name=Save]')
  await expect.poll(drawn).not.toBe(before)
  await pane.locator('.agent-cursor svg').waitFor()
  if (process.env.PITTER_SHOTS) await win.screenshot({ path: join(process.env.PITTER_SHOTS, 'agent-cursor.png') })
  await pane.getByRole('button', { name: /공간 끝내기|End space/ }).click()
  await pane.waitFor({ state: 'detached' })
  expect(await s.send({ page: 'p1', action: { do: 'reload' } })).toHaveProperty('error')
})

test('can answer a new window that shows a dialog as soon as it opens', async () => {
  const s = await space('/windows')
  await s.send({ page: 'p1', action: { do: 'click', target: 'loc=role:button[name=Alert window]', timeout: 2000 } })
  const at = Date.now()
  await expect
    .poll(async () => JSON.stringify(await s.send({ page: 'p2', action: { do: 'snapshot' } })), {
      timeout: 5000,
    })
    .toMatch(/dialog_open.*expired/)
  await s.act({ do: 'dialog', accept: true }, 'p2')
  expect(await s.read({}, 'p2')).toContain('Main text')
  expect(await s.title('p2')).toBe('After answer')
  expect(Date.now() - at).toBeLessThan(5000)
  expect(await s.title()).toBe('Opener')
})

test('printing and copying are blocked from the start in new windows too', async () => {
  const s = await space('/windows')
  await s.click('loc=role:button[name=Empty window]')
  expect(await s.title()).toBe('empty window false,false')
  await s.click('loc=role:button[name=Receipt]')
  await expect.poll(() => s.title('p3')).toBe('print false')
})

test('does not click an element covering an iframe instead', async () => {
  const s = await space('/traps')
  const refs = (await s.read({ full: true }))
    .match(/button "Inside" \[ref=(\d+)\]/g)!
    .map((x) => `@${/\d+/.exec(x)![0]}`)
  expect(refs).toHaveLength(2)
  for (const r of refs) expect(await s.fails({ do: 'click', target: r })).toMatch(/^not_actionable .*covers it/)
  expect(await s.title()).toBe('Traps')
})

test('keys sent to a target that cannot take focus do not go to another element', async () => {
  const s = await space('/traps')
  await s.act({ do: 'press', keys: 'Shift', target: 'loc=css:#del' }).catch(() => {})
  await s.act({ do: 'press', keys: 'Tab', target: 'loc=css:#del' }).catch(() => {})
  await s.act({ do: 'press', keys: 'ArrowDown', target: 'loc=css:#del' })
  expect(await s.fails({ do: 'press', keys: 'Enter', target: 'loc=css:#save' })).toMatch(/^not_actionable .*disabled/)
  expect(await s.fails({ do: 'press', keys: 'Enter', target: 'loc=css:#plain' })).toMatch(/^not_actionable .*focus/)
  expect(await s.title()).toBe('Traps')
})

/** Number of menu and picker windows of this app on screen (macOS). Electron does not know about operating system menus. */
async function menus(): Promise<number> {
  const pids = await app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => m.pid))
  const code = `ObjC.import('CoreGraphics'); const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0)))
    all.filter((w) => ${JSON.stringify(pids)}.includes(w.kCGWindowOwnerPID) && (w.kCGWindowLayer > 0 || /color/i.test(w.kCGWindowName || ''))).length`
  const child = spawn('osascript', ['-l', 'JavaScript', '-e', code])
  let out = ''
  child.stdout.on('data', (d) => (out += d))
  await new Promise((done) => child.on('close', done))
  if (!/^\d+\s*$/.test(out)) throw new Error(`Could not read the window list: ${out}`)
  return Number(out)
}

test.runIf(process.platform === 'darwin')('dropdowns and pickers show no menu on the user screen', async () => {
  const s = await space('/pickers')
  const before = await menus()
  expect(await s.fails({ do: 'click', target: 'loc=css:#s' })).toMatch(/^not_actionable .*select/)
  expect(await s.fails({ do: 'click', target: 'loc=css:#c' })).toMatch(/^not_actionable .*fill/)
  expect(await s.fails({ do: 'press', keys: 'ArrowDown', target: 'loc=css:#s' })).toMatch(/^not_actionable .*select/)
  await s.click('loc=role:button[name=Open]')
  expect(await s.title()).toBe('Tried to open')
  await s.click('loc=css:#d')
  await s.act({ do: 'press', keys: 'Space', target: 'loc=css:#d' })
  await new Promise((r) => setTimeout(r, 400))
  expect(await menus()).toBe(before)
  await s.click('loc=css:#l')
  await s.act({ do: 'press', keys: 'ArrowDown' })
  await new Promise((r) => setTimeout(r, 400))
  expect(await menus(), 'datalist').toBe(before)
  // Multi-select lists, selecting and filling still work.
  await s.act({ do: 'select', target: 'loc=css:#s', values: ['Paid'] })
  await s.act({ do: 'fill', target: 'loc=css:#c', text: '#ff0000' })
  expect((await s.act({ do: 'evaluate', code: 's.value + c.value' })).value).toBe('Paid#ff0000')
  expect(
    await app.evaluate(({ webContents }) =>
      webContents
        .getAllWebContents()
        .filter((w) => /pickers/.test(w.getURL()))
        .map((w) => w.isAudioMuted()),
    ),
  ).toEqual([true])
})
