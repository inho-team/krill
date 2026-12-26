import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig } from './helpers.js'

const BASE = 'http://127.0.0.1:47800/cli/v1/capture'
const b64 = (s: string) => Buffer.from(s).toString('base64')
const reply = (...at: number[]) => ({
  screen: 'settings',
  name: 'Settings',
  size: { width: 1440, height: 900 },
  shots: at.map((ms) => ({ png: b64(`PNG${ms}`), at: ms })),
})
function setup(r: object = reply(900), steps?: unknown) {
  const t = rig({ reply: r })
  t.io.cwd = t.dir
  if (steps !== undefined)
    writeFileSync(join(t.dir, 's.json'), typeof steps === 'string' ? steps : JSON.stringify(steps))
  return { ...t, shot: (...a: string[]) => run(['capture', 'shot', ...a], t.io) }
}
const shot = { do: 'screenshot' }

test('writes one picture and says that the data is a sample', async () => {
  const t = setup()
  expect(
    await t.shot(
      'settings',
      '--size',
      '1440x900',
      '--lang',
      'en',
      '--skin',
      'navy',
      '--theme',
      'light',
      '--out',
      'a/s.png',
    ),
  ).toBe(0)
  expect(t.calls).toMatchObject([
    {
      method: 'POST',
      url: `${BASE}/shot`,
      body: {
        screen: 'settings',
        size: { width: 1440, height: 900 },
        lang: 'en',
        skin: 'navy',
        theme: 'light',
        steps: [],
      },
    },
  ])
  const file = join(t.dir, 'a/s.png')
  expect(readFileSync(file, 'utf8')).toBe('PNG900')
  expect(t.out()).toBe(
    `Saved: ${file} (1440×900, Settings)\nThis screen shows sample data, not the state of a real device.\n`,
  )
})

test('writes several pictures into a folder in order, with times', async () => {
  const t = setup(reply(400, 2100), [shot, { do: 'click', target: 'text=Next' }])
  expect(await t.shot('settings', '--steps', 's.json', '--out', 'out', '--json')).toBe(0)
  const files = ['01.png', '02.png'].map((f) => join(t.dir, 'out', f))
  expect(files.map((f) => readFileSync(f, 'utf8'))).toEqual(['PNG400', 'PNG2100'])
  expect(JSON.parse(t.out())).toEqual({
    screen: 'settings',
    name: 'Settings',
    size: { width: 1440, height: 900 },
    shots: [
      { file: files[0], at: 400 },
      { file: files[1], at: 2100 },
    ],
  })
})

test('writes to a temporary folder without --out', async () => {
  const t = setup()
  expect(await t.shot('settings', '--json')).toBe(0)
  const [{ file }] = (JSON.parse(t.out()) as { shots: [{ file: string }] }).shots
  expect(file).toMatch(/pitter-capture-[^/\\]+[/\\]settings\.png$/)
  expect(existsSync(file)).toBe(true)
})

test.each<[string, string[], unknown, string]>([
  ['a steps file that is not JSON', ['--steps', 's.json'], '[', 'not JSON'],
  ['a missing steps file', ['--steps', 'none.json'], undefined, 'ENOENT'],
  ['a steps file that is not an array', ['--steps', 's.json'], {}, 'array'],
  ['an unknown step', ['--steps', 's.json'], [shot, { do: 'evaluate', code: '1' }], 'Step 2 is wrong: Allowed actions'],
  ['too many pictures', ['--steps', 's.json'], Array.from({ length: 13 }, () => shot), 'At most 12'],
  ['a file for several pictures', ['--steps', 's.json', '--out', 'a.png'], [shot, shot], 'must be a folder'],
  ['an existing file', ['--out', 'have.png'], undefined, 'not overwritten'],
  ['an unknown size', ['--size', '10x10'], undefined, 'like 1440x900'],
  ['an unknown skin', ['--skin', 'none'], undefined, 'must be one of'],
])('refuses before capturing: %s', async (_name, argv, steps, why) => {
  const t = setup(reply(1), steps)
  writeFileSync(join(t.dir, 'have.png'), 'before')
  expect(await t.shot('settings', ...argv)).toBe(2)
  expect(t.err()).toContain(why)
  expect(t.calls).toEqual([])
  expect(readFileSync(join(t.dir, 'have.png'), 'utf8')).toBe('before')
})

test('never sends a screen name that looks like a path', async () => {
  const t = setup()
  expect(await t.shot('../x')).toBe(2)
  expect(t.calls).toEqual([])
})

test('reports a refusal and creates no file', async () => {
  const t = rig({ status: 404, reply: { code: 'not_found', message: 'Unknown screen: x. Available screens: home' } })
  t.io.cwd = t.dir
  expect(await run(['capture', 'shot', 'x', '--out', 'x.png'], t.io)).toBe(1)
  expect(t.err()).toContain('Available screens: home')
  expect(readdirSync(t.dir)).not.toContain('x.png')
})

test('prints the screen list and a menu as text', async () => {
  const list = rig()
  expect(await run(['capture', 'screens'], list.io)).toBe(0)
  expect(list.out()).toBe('settings  Settings  1440×900\n')
  const items = [
    { label: 'Settings…', keys: 'CmdOrCtrl+,', enabled: true },
    { label: 'Keep running in tray on close', enabled: false, checked: true },
  ]
  const menu = rig({ reply: { menu: [{ label: 'Pitter', enabled: true, items }] } })
  expect(await run(['capture', 'menu', 'app', '--lang', 'en'], menu.io)).toBe(0)
  expect(menu.calls[0]!.url).toBe(`${BASE}/menu/app?lang=en`)
  expect(menu.out()).toBe('Pitter\n  Settings…  CmdOrCtrl+,\n  [x] Keep running in tray on close  (off)\n')
  expect(await run(['capture', 'menu', 'none'], rig().io)).toBe(2)
  expect(await run(['capture', 'record'], rig().io)).toBe(2)
})
