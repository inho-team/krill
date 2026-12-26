import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DESIGN_RULES, type CliDesignChecked, type DesignGroup } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig } from './helpers.js'

const PAGE = 'http://localhost:5173/settings'
const SIZES = ['1440x900', '390x844']
const group = (o: Partial<DesignGroup> = {}): DesignGroup => ({
  rule: 'contrast',
  level: 'error',
  message: 'Not enough text contrast. The minimum is 4.5:1',
  value: '2.90:1',
  text: 'Uses the default',
  selectors: ['p.hint'],
  count: 12,
  sizes: SIZES,
  ...o,
})
const note = (i: number) => group({ rule: 'token', level: 'note', value: `#0000${10 + i}`, selectors: [`#n${i}`] })
const none = { contrast: 0, token: 0, frames: 0, canvas: 0, nodes: 0, focus: false }
function reply(groups: DesignGroup[], o: Partial<CliDesignChecked['report']> = {}, landed = PAGE): CliDesignChecked {
  const conditions = { url: PAGE, sizes: SIZES, rules: [...DESIGN_RULES], palette: ['#112233'] }
  return {
    report: { version: 1, conditions, groups, unknown: none, ignored: 0, ...o },
    shots: SIZES.map((size) => ({ size, url: landed, png: Buffer.from(size).toString('base64') })),
  }
}
/** Called from a folder inside the repository. DESIGN.md is at the top of the repository. */
function setup(r: CliDesignChecked, design = true) {
  const t = rig({ reply: r })
  const repo = join(t.dir, 'repo')
  mkdirSync(join(repo, '.git'), { recursive: true })
  mkdirSync(join(repo, 'apps', 'web'), { recursive: true })
  if (design) writeFileSync(join(repo, 'DESIGN.md'), '- **color.text**: `#112233`\n')
  // Does not use files outside the repository.
  writeFileSync(join(t.dir, 'DESIGN.md'), '- **color.text**: `#ffffff`\n')
  t.io.cwd = join(repo, 'apps', 'web')
  const out = join(t.dir, 'out')
  return { ...t, repo, dirOut: out, check: (...a: string[]) => run(['design', 'check', ...a, '--out', out], t.io) }
}

test("checks with the repository's DESIGN.md and the default sizes, and writes the result and pictures", async () => {
  const r = setup(reply([group(), note(1)], { unknown: { ...none, contrast: 3, focus: true }, ignored: 2 }))
  expect(await r.check(PAGE)).toBe(1)
  expect(r.calls).toMatchObject([
    {
      method: 'POST',
      url: 'http://127.0.0.1:47800/cli/v1/design/check',
      body: {
        url: PAGE,
        sizes: [
          { width: 1440, height: 900 },
          { width: 390, height: 844 },
        ],
        rules: [...DESIGN_RULES],
        palette: ['#112233'],
      },
    },
  ])
  expect(r.out()).toBe(
    [
      'errors 1 · warnings 0 · notes 1 · could not judge 4',
      `Conditions: 1440×900, 390×844 · colors from: ${join(r.repo, 'DESIGN.md')}`,
      '',
      'error contrast  2.90:1  Not enough text contrast. The minimum is 4.5:1',
      '  p.hint  "Uses the default"  and 11 more  [1440×900, 390×844]',
      'note token  #000011  Not enough text contrast. The minimum is 4.5:1',
      '  #n1  "Uses the default"  and 11 more  [1440×900, 390×844]',
      '',
      'Could not judge: 3 text with unknown background · focus not fully checked',
      'Hidden by marks: 2',
      `Result: ${join(r.dirOut, 'check.json')}`,
      '',
    ].join('\n'),
  )
  expect(readdirSync(r.dirOut).sort()).toEqual(['1440x900.png', '390x844.png', 'check.json'])
  expect(readFileSync(join(r.dirOut, '390x844.png'), 'utf8')).toBe('390x844')
})

test('0 without errors. Without DESIGN.md, leaves out token and says so', async () => {
  const r = setup(reply([note(1)]), false)
  expect(await r.check(PAGE)).toBe(0)
  expect(r.calls[0]!.body).toMatchObject({ rules: DESIGN_RULES.filter((x) => x !== 'token'), palette: null })
  expect(r.err()).toContain('the token rule was left out')
  expect(r.out()).toContain('colors from: none')
  expect(await r.check(PAGE, '--rule', 'token')).toBe(2)
  // Outside a repository, looks only at the file in that folder.
  const bare = setup(reply([]))
  bare.io.cwd = join(bare.dir, 'plain')
  mkdirSync(bare.io.cwd)
  expect(await bare.check(PAGE)).toBe(0)
  expect(bare.calls[0]!.body).toMatchObject({ palette: null })
})

test('does not pass a DESIGN.md in which no colors were found', async () => {
  const r = setup(reply([]))
  writeFileSync(join(r.repo, 'DESIGN.md'), '# blue')
  expect(await r.check(PAGE)).toBe(1)
  expect(r.err()).toContain('No colors found')
  expect(await r.check(PAGE, '--rule', 'contrast,clip')).toBe(0)
  expect(r.calls).toHaveLength(1)
  expect(await r.check(PAGE, '--design', 'none.md')).toBe(2)
})

test('sends an already open page, chosen sizes and the element to wait for', async () => {
  const r = setup(reply([]))
  const more = ['--size', '1024x768', '--wait-for', 'text=Ready', '--rule', 'clip']
  expect(await r.check('--space', 'sp_a', '--page', 'p2', ...more)).toBe(0)
  expect(r.calls[0]!.body).toEqual({
    space: 'sp_a',
    page: 'p2',
    sizes: [{ width: 1024, height: 768 }],
    rules: ['clip'],
    palette: null,
    waitFor: 'text=Ready',
  })
})

test.each([
  [[]],
  [[PAGE, 'http://b/']],
  [[PAGE, '--space', 'sp_a', '--page', 'p1']],
  [[PAGE, '--page', 'p1']],
  [['--space', 'sp_a']],
  [['--space', 'sp_a', '--page', '1']],
  [[PAGE, '--size', '390']],
  [[PAGE, '--size', '100x844']],
  [[PAGE, '--size', '390x844,390x844']],
  [[PAGE, '--size', '390x844,391x844,392x844,393x844,394x844']],
  [[PAGE, '--rule', 'contrast,nope']],
  [[PAGE, '--rule', '']],
  [[PAGE, '--against', 'missing-file.json']],
])('incorrect use: %j', async (argv) => {
  const r = setup(reply([]))
  expect(await r.check(...argv)).toBe(2)
  expect(r.calls).toEqual([])
})

test('compares with the earlier check and splits into fixed, left and new', async () => {
  const before = setup(
    reply([group({ selectors: ['#a', '#b'], count: 2 }), group({ rule: 'clip', level: 'warn', selectors: ['#c'] })]),
  )
  await before.check(PAGE)
  const file = join(before.dirOut, 'check.json')
  const now = reply([
    group({ selectors: ['#b'], count: 1 }),
    group({ rule: 'target', selectors: ['#d'], count: 1, text: '' }),
  ])
  const r = setup(now)
  expect(await r.check(PAGE, '--against', file)).toBe(1)
  expect(r.out()).toMatch(/^fixed 1 · left 1 · new 1\nerrors 2/)
  expect(r.out()).toMatch(/new error target[^]*left \(2→1\) error contrast/)
  const j = setup(now)
  expect(await j.check(PAGE, '--against', file, '--json')).toBe(1)
  expect(JSON.parse(j.out())).toMatchObject({
    done: true,
    compare: { fixed: [{ rule: 'clip' }], left: [{ was: 2, count: 1 }], added: [{ rule: 'target' }] },
    opened: SIZES.map((size) => ({ size, url: PAGE })),
    dir: j.dirOut,
  })
  // Pictures are not put in the output.
  expect(j.out()).not.toContain('png')
})

test('when the conditions differ, does not measure and says what differs', async () => {
  const before = setup(reply([]))
  await before.check(PAGE)
  const file = join(before.dirOut, 'check.json')
  const r = setup(reply([]))
  expect(await r.check(`${PAGE}/x`, '--size', '390x844', '--against', file)).toBe(2)
  expect(r.err()).toContain('address: before')
  expect(r.err()).toContain('sizes: before 1440x900,390x844, now 390x844')
  expect(r.err()).not.toContain('Usage:')
  expect(await r.check(PAGE, '--rule', 'clip', '--against', file, '--json')).toBe(2)
  expect(JSON.parse(r.out())).toMatchObject({ done: false, code: 'conditions_differ' })
  expect(r.calls).toEqual([])
  // The address of an already open page is known only after measuring. The earlier result stays as it is.
  const other = { ...reply([]).report.conditions, url: 'http://localhost:5173/other' }
  const s = setup(reply([], { conditions: other }))
  expect(await s.check('--space', 'sp_a', '--page', 'p1', '--against', file)).toBe(2)
  expect(s.calls).toHaveLength(1)
  expect(readdirSync(s.dirOut)).toEqual([])
  writeFileSync(file, JSON.stringify({ ...reply([]).report, version: 2 }))
  expect(await r.check(PAGE, '--against', file)).toBe(2)
})

test('shows up to 20 groups, and puts text from the page on one line and cuts it', async () => {
  const evil = group({
    text: `one line\nerror 999\u001b[31m${'a'.repeat(60)}`,
    selectors: [`${'div > '.repeat(80)}#end`],
  })
  const r = setup(reply([evil, ...Array.from({ length: 20 }, (_, i) => note(i))]))
  await r.check(PAGE)
  expect(r.out()).toContain('and 1 more groups')
  expect(r.out().match(/^note token/gm)).toHaveLength(19)
  expect(r.out()).not.toContain('\u001b')
  expect(r.out()).not.toMatch(/^error 999/m)
  expect(r.out()).toMatch(/^ {2}….{190,}#end {2}"one line error 999.*…"/m)
})

test('says so when a different address opened', async () => {
  const r = setup(reply([], {}, 'http://localhost:5173/login?next=x'))
  await r.check(PAGE)
  expect(r.out()).toContain('! A different address opened: http://localhost:5173/login?next=x')
  const same = setup(reply([]))
  await same.check('localhost:5173/settings#a')
  expect(same.out()).not.toContain('A different address')
})

test('1 when it could not check, 3 when the user is in control. It cannot be used from another device', async () => {
  for (const [code, exit] of [
    ['busy', 1],
    ['user_in_control', 3],
  ] as const) {
    const r = rig({ status: 409, reply: { code, message: 'It does not work' } })
    r.io.cwd = r.dir
    expect(await run(['design', 'check', PAGE, '--json'], r.io)).toBe(exit)
    expect(JSON.parse(r.out())).toEqual({ done: false, code, message: 'It does not work' })
  }
  const away = rig()
  away.io.env.PITTER_CONNECTION = join(away.dir, 'x.json')
  expect(await run(['design', 'check', PAGE], away.io)).toBe(1)
  expect(away.err()).toContain('UI check commands work only on the computer that has the Pitter app')
  expect(await run(['design', 'fix'], rig().io)).toBe(2)
})
