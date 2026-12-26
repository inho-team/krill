import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig, space } from './helpers.js'

type Act = { page?: string; open?: string; close?: string; action?: Record<string, unknown> }
/** Runs a script. act is the server's answer to each action. For an error, throw { code, message }. */
async function script(code: string, act: (a: Act) => unknown = () => ({})) {
  const r = rig({ stdin: code })
  const base = r.io.fetch
  const acts: Act[] = []
  r.io.fetch = async (input, init) => {
    if (!String(input).endsWith('/actions')) return base(input, init)
    const a = JSON.parse(String(init!.body)) as Act
    acts.push(a)
    try {
      const receipt = await act(a)
      return Response.json({ ...(a.open ? { page: 'p1' } : {}), receipt, space })
    } catch (e) {
      return Response.json(e, { status: 409 })
    }
  }
  const exit = await run(['browser', 'run', space.id, '--file', '-'], r.io)
  return { exit, acts, out: r.out(), err: r.err(), dir: r.dir, calls: r.calls }
}
const STATUS = '[sp_abc-1 "Pricing research" agent: p1 "Pricing", p2 "Payment" (opened from p1)]\n'

test('creates, lists and finishes a space', async () => {
  const c = rig({ me: 's1' })
  expect(await run(['browser', 'create', '--name', 'Pricing research', '--ticket', 'PIT-12'], c.io)).toBe(0)
  expect(c.calls[0]).toMatchObject({ method: 'POST', body: { name: 'Pricing research', ticket: 'PIT-12', me: 's1' } })
  expect(c.out()).toBe('Created: sp_abc-1 "Pricing research"\n')
  const l = rig({ me: 's1' })
  expect(await run(['browser', 'list'], l.io)).toBe(0)
  expect(l.calls[0]!.url).toMatch(/\/browser\/spaces\?me=s1$/)
  expect(l.out()).toBe(STATUS)
  const f = rig()
  expect(await run(['browser', 'finish', 'sp_abc-1'], f.io)).toBe(0)
  expect(f.calls[0]!.url).toMatch(/\/browser\/spaces\/sp_abc-1\/finish$/)
  expect(f.out()).toBe('Finished: sp_abc-1\n')
})

test('gives the reason when it is unknown whose spaces to look for', async () => {
  const r = rig()
  expect(await run(['browser', 'list'], r.io)).toBe(1)
  expect(r.err()).toContain('--ticket')
  expect(r.calls).toEqual([])
})

const waiting = { ...space, state: 'waiting', pages: [{ page: 'p1', url: '', title: '' }] }

test.each([
  [['login', 'sp_abc-1', 'example.com'], '/login', { site: 'example.com' }],
  [['handoff', 'sp_abc-1', '--reason', 'Sign-in needed'], '/handoff', { reason: 'Sign-in needed' }],
])('after asking, exits with 3 and says how to wait: %j', async (argv, path, body) => {
  const r = rig({ reply: { space: waiting } })
  expect(await run(['browser', ...argv], r.io)).toBe(3)
  expect(r.calls[0]).toMatchObject({ method: 'POST', body })
  expect(r.calls[0]!.url).toMatch(new RegExp(`/browser/spaces/sp_abc-1${path}$`))
  expect(r.out()).toBe(`[sp_abc-1 "Pricing research" waiting for the user's answer: p1]\n`)
  expect(r.err()).toContain('pitter browser wait sp_abc-1')
})

test('can ask for a sign-in while creating', async () => {
  const r = rig({ reply: { space: waiting } })
  expect(await run(['browser', 'create', '--name', 'a', '--login', 'example.com'], r.io)).toBe(0)
  expect(r.calls[0]!.body).toEqual({ name: 'a', login: 'example.com' })
  expect(r.out()).toBe('Created: sp_abc-1 "Pricing research"\n')
  expect(r.err()).toContain('pitter browser wait sp_abc-1')
})

test.each([
  [{ space, answer: { kind: 'handoff' } }, 0, 'handed control back'],
  [{ space, answer: { kind: 'login', site: 'example.com', empty: false } }, 0, 'The example.com sign-in can be used'],
  [{ space, answer: { kind: 'login', site: 'example.com', empty: true } }, 0, 'has never signed in'],
  [{ space, answer: { kind: 'permission' } }, 0, 'granted the permission'],
  [{ space }, 0, ''],
  [{ space: waiting }, 3, "Still waiting for the user's answer"],
  [{ space: { ...waiting, state: 'user' } }, 3, 'still in control'],
])('reports the result of wait by exit code and text: %#', async (reply, exit, text) => {
  const r = rig({ reply })
  expect(await run(['browser', 'wait', 'sp_abc-1'], r.io)).toBe(exit)
  expect(r.calls[0]!.url).toMatch(/\/browser\/spaces\/sp_abc-1\/wait\?timeout=90$/)
  expect(r.out() + r.err()).toContain(text)
})

test('when refused, exits with 1 and gives the reason', async () => {
  const r = rig({ reply: { code: 'denied', message: 'The user refused.' }, status: 409 })
  expect(await run(['browser', 'wait', 'sp_abc-1', '--timeout', '5'], r.io)).toBe(1)
  expect(r.err()).toBe('The user refused.\n')
})

test.each([
  ['wait', 'sp_abc-1', '--timeout', '281'],
  ['wait', 'sp_abc-1', '--timeout', 'x'],
  ['handoff', 'sp_abc-1'],
  ['login', 'sp_abc-1'],
])('an incorrect request does not call the server: %s %s %s', async (...argv) => {
  const r = rig()
  expect(await run(['browser', ...argv], r.io)).toBe(2)
  expect(r.calls).toEqual([])
})

test('can finish and leave the pages', async () => {
  const r = rig()
  expect(await run(['browser', 'finish', 'sp_abc-1', '--keep'], r.io)).toBe(0)
  expect(r.calls[0]!.body).toEqual({ keep: true })
  expect(r.out()).toContain('left for the user')
})

test('any command gives 3 without control', async () => {
  const r = rig({
    reply: { code: 'user_in_control', message: 'The user is in control.' },
    status: 409,
    stdin: 'await 1',
  })
  expect(await run(['browser', 'run', 'sp_abc-1'], r.io)).toBe(3)
  expect(r.err()).toContain('The user is in control.')
})

test('when the user takes over during a run, exits with 3 and says how far it got', async () => {
  let n = 0
  const r = await script(
    `const p = space.page('p1')\nawait p.click('@1')\nawait p.fill('@2', 'a')\nawait p.click('@3')`,
    () => {
      if (++n === 3) throw { code: 'user_in_control', message: 'The user is in control.' }
      return {}
    },
  )
  expect(r.exit).toBe(3)
  expect(r.err).toContain('Actions finished: 2 (last: p1.fill())')
  // Even if the script catches the error and goes on, stopped is stopped.
  const caught = await script(`try { await space.page('p1').click('@1') } catch {}`, () => {
    throw { code: 'waiting_approval', message: 'Waiting.' }
  })
  expect(caught.exit).toBe(3)
})

test.each([['create'], ['create', '--name', ' '], ['run'], ['nope'], ['create', '--name', 'a', '--ticket', 'x']])(
  'incorrect use: %s',
  async (...argv) => expect(await run(['browser', ...argv], rig().io)).toBe(2),
)

test("sends the script's actions in order and writes the state at the end", async () => {
  const r = await script(
    `const page = await space.newPage('http://localhost:5173')
await page.fill('loc=role:textbox[name=Name]', 'krill')
await page.click('loc=role:button[name=Save]', { timeout: 3000 })
await page.select('@3', 'Paid')
await page.waitForText('Saved')
console.log(await page.snapshot({ interactive: true }))
console.log(page.name, page.url(), page.title(), (await space.pages()).length, { a: 1 })
await space.page('p2').close()`,
    (a) => (a.action?.do === 'snapshot' ? { value: 'page "Pricing"' } : {}),
  )
  expect(r.err).toBe('')
  expect(r.exit).toBe(0)
  expect(r.acts).toEqual([
    { open: 'http://localhost:5173' },
    { page: 'p1', action: { do: 'fill', target: 'loc=role:textbox[name=Name]', text: 'krill' } },
    { page: 'p1', action: { do: 'click', target: 'loc=role:button[name=Save]', timeout: 3000 } },
    { page: 'p1', action: { do: 'select', target: '@3', values: ['Paid'] } },
    { page: 'p1', action: { do: 'waitForText', text: 'Saved' } },
    { page: 'p1', action: { do: 'snapshot', interactive: true } },
    { close: 'p2' },
  ])
  expect(r.out).toBe(`page "Pricing"\np1 http://localhost:5173/ Pricing 2 { a: 1 }\n${STATUS}`)
})

test('evaluate sends the function and arguments as text', async () => {
  const r = await script(
    `const p = space.page('p1')
console.log(await p.evaluate((s) => document.querySelector(s).textContent, '#a'), await p.evaluate('1 + 1'))`,
    () => ({ value: 2 }),
  )
  expect(r.acts.map((a) => a.action!.code)).toEqual(['((s) => document.querySelector(s).textContent)("#a")', '1 + 1'])
  expect(r.out).toBe(`2 2\n${STATUS}`)
})

test('on failure, gives the code and the script line, and still writes the state', async () => {
  const r = await script(`const p = space.page('p1')\n\nawait p.click('@9')\nconsole.log('not printed')`, () => {
    throw { code: 'stale_ref', message: 'Read it again.' }
  })
  expect(r.exit).toBe(1)
  expect(r.err).toMatch(/stale_ref: Read it again\./)
  expect(r.err).toContain('script.js:3')
  expect(r.out).toBe(STATUS)
  const own = await script(`\nnull.x`)
  expect([own.exit, own.err]).toEqual([1, expect.stringMatching(/TypeError[\s\S]*script\.js:2/)])
  const syntax = await script(`await space.pages()\nconst = 1`)
  expect([syntax.exit, syntax.err]).toEqual([1, expect.stringMatching(/script\.js:2[\s\S]*SyntaxError/)])
})

test('a script can catch an error and go on', async () => {
  const r = await script(
    `try { await space.page('p1').click('@9') } catch (e) { console.log('caught', e.code) }`,
    () => {
      throw { code: 'stale_ref', message: 'x' }
    },
  )
  expect([r.exit, r.out]).toEqual([0, `caught stale_ref\n${STATUS}`])
})

test('waits to the end and reports the failure even when await is missing', async () => {
  const late = (fail: boolean) => async () => {
    await new Promise((r) => setTimeout(r, 20))
    if (fail) throw { code: 'not_found', message: 'missing' }
    return {}
  }
  const bad = await script(`space.page('p1').click('@9')`, late(true))
  expect([bad.exit, bad.err]).toEqual([1, expect.stringMatching(/await[\s\S]*not_found: missing/)])
  const ok = await script(`space.page('p1').click('@9')`, late(false))
  expect([ok.exit, ok.err]).toEqual([0, expect.stringContaining('await')])
})

test('does the remaining actions and says so even when await is missing before a helper function', async () => {
  const seen: string[] = []
  const slow = (fail: boolean) => async (act: Act) => {
    const a = act.action!
    await new Promise((r) => setTimeout(r, 10))
    seen.push(String(a.do))
    if (fail && a.do === 'click') throw { code: 'not_found', message: 'missing' }
    return {}
  }
  const save = (body: string) => `const p = space.page('p1')
async function save() { ${body} }
save()`
  const two = `await p.fill('@1', 'a'); await p.click('@2')`
  const ok = await script(save(two), slow(false))
  expect(seen).toEqual(['fill', 'click'])
  expect([ok.exit, ok.err]).toEqual([0, expect.stringContaining('await')])
  // Neither a failure caught inside the function nor an uncaught one passes silently.
  const caught = await script(save(`try { ${two} } catch {}`), slow(true))
  expect(caught.err).toContain('await')
  const bad = await script(save(two), slow(true))
  expect([bad.exit, bad.err]).toEqual([1, expect.stringContaining('not_found: missing')])
  expect(bad.out.trim().split('\n').at(-1)).toBe(STATUS.trim())
})

test('writes dialogs, new pages and notes without being asked', async () => {
  const r = await script(`const x = await space.page('p1').click('@1'); console.log(x.popups[0])`, () => ({
    notes: ['The navigation has not finished yet.'],
    popups: ['p2'],
    dialog: { type: 'confirm', message: 'Delete it?' },
  }))
  expect(r.out).toBe(`p2\n${STATUS}`)
  expect(r.err).toBe(
    '! p1: The navigation has not finished yet.\n! p1: a new page opened: p2\n! p1: confirm dialog opened: "Delete it?". Answer with acceptDialog() or dismissDialog().\n',
  )
})

test('saves a screenshot as a file and gives the path', async () => {
  const png = Buffer.from('image').toString('base64')
  const r = rig({ stdin: '' })
  const file = join(r.dir, 'a.png')
  const s = await script(
    `const p = space.page('p1')\nconsole.log(await p.screenshot({ path: ${JSON.stringify(file)}, full: true }))\nconsole.log(await p.screenshot())`,
    () => ({ value: png }),
  )
  const [first, second] = s.out.split('\n')
  expect(first).toBe(file)
  expect(readFileSync(file, 'utf8')).toBe('image')
  expect(second).toMatch(/\.png$/)
  expect(existsSync(second!)).toBe(true)
  expect(s.acts[0]!.action).toEqual({ do: 'screenshot', full: true })
})

test('first checks that the command can read the file to upload', async () => {
  const r = rig()
  const file = join(r.dir, 'a.txt')
  writeFileSync(file, 'x')
  const ok = await script(`await space.page('p1').upload('@1', ${JSON.stringify(file)})`)
  expect(ok.acts[0]!.action).toEqual({ do: 'upload', target: '@1', paths: [file] })
  const bad = await script(`await space.page('p1').upload('@1', '/no/such')`)
  expect([bad.exit, bad.acts, bad.err]).toEqual([1, [], expect.stringContaining('/no/such')])
})

test('does not run the script when the run cannot be opened', async () => {
  const r = rig({
    stdin: 'console.log(1)',
    status: 409,
    reply: { code: 'busy', message: 'Another script is running.' },
  })
  expect(await run(['browser', 'run', 'sp_x'], r.io)).toBe(1)
  expect(r.out()).toBe('')
  expect(r.err()).toContain('Another script is running.')
})
