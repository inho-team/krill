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
  message: '글자 대비가 모자란다. 기준 4.5:1',
  value: '2.90:1',
  text: '기본값을 씁니다',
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
/** 저장소 안의 폴더에서 부른다. DESIGN.md는 저장소 맨 위에 있다. */
function setup(r: CliDesignChecked, design = true) {
  const t = rig({ reply: r })
  const repo = join(t.dir, 'repo')
  mkdirSync(join(repo, '.git'), { recursive: true })
  mkdirSync(join(repo, 'apps', 'web'), { recursive: true })
  if (design) writeFileSync(join(repo, 'DESIGN.md'), '- **color.text**: `#112233`\n')
  // 저장소 밖의 파일은 쓰지 않는다.
  writeFileSync(join(t.dir, 'DESIGN.md'), '- **color.text**: `#ffffff`\n')
  t.io.cwd = join(repo, 'apps', 'web')
  const out = join(t.dir, 'out')
  return { ...t, repo, dirOut: out, check: (...a: string[]) => run(['design', 'check', ...a, '--out', out], t.io) }
}

test('저장소의 DESIGN.md와 기본 크기로 검사하고, 결과와 사진을 쓴다', async () => {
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
      '오류 1 · 경고 0 · 참고 1 · 판정 못 함 4',
      `조건: 1440×900, 390×844 · 색 기준: ${join(r.repo, 'DESIGN.md')}`,
      '',
      '오류 contrast  2.90:1  글자 대비가 모자란다. 기준 4.5:1',
      '  p.hint  "기본값을 씁니다"  외 11곳  [1440×900, 390×844]',
      '참고 token  #000011  글자 대비가 모자란다. 기준 4.5:1',
      '  #n1  "기본값을 씁니다"  외 11곳  [1440×900, 390×844]',
      '',
      '판정 못 함: 바탕을 알 수 없는 글자 3곳 · 포커스를 다 보지 못함',
      '표시로 숨긴 것: 2곳',
      `결과: ${join(r.dirOut, 'check.json')}`,
      '',
    ].join('\n'),
  )
  expect(readdirSync(r.dirOut).sort()).toEqual(['1440x900.png', '390x844.png', 'check.json'])
  expect(readFileSync(join(r.dirOut, '390x844.png'), 'utf8')).toBe('390x844')
})

test('오류가 없으면 0이다. DESIGN.md가 없으면 token을 빼고 알린다', async () => {
  const r = setup(reply([note(1)]), false)
  expect(await r.check(PAGE)).toBe(0)
  expect(r.calls[0]!.body).toMatchObject({ rules: DESIGN_RULES.filter((x) => x !== 'token'), palette: null })
  expect(r.err()).toContain('token 규칙을 뺐다')
  expect(r.out()).toContain('색 기준: 없음')
  expect(await r.check(PAGE, '--rule', 'token')).toBe(2)
  // 저장소가 아니면 그 폴더의 파일만 본다.
  const bare = setup(reply([]))
  bare.io.cwd = join(bare.dir, 'plain')
  mkdirSync(bare.io.cwd)
  expect(await bare.check(PAGE)).toBe(0)
  expect(bare.calls[0]!.body).toMatchObject({ palette: null })
})

test('색을 찾지 못한 DESIGN.md는 통과로 넘기지 않는다', async () => {
  const r = setup(reply([]))
  writeFileSync(join(r.repo, 'DESIGN.md'), '# 파란색')
  expect(await r.check(PAGE)).toBe(1)
  expect(r.err()).toContain('No colors found')
  expect(await r.check(PAGE, '--rule', 'contrast,clip')).toBe(0)
  expect(r.calls).toHaveLength(1)
  expect(await r.check(PAGE, '--design', 'none.md')).toBe(2)
})

test('이미 연 페이지와 고른 크기, 기다릴 요소를 보낸다', async () => {
  const r = setup(reply([]))
  const more = ['--size', '1024x768', '--wait-for', 'text=준비', '--rule', 'clip']
  expect(await r.check('--space', 'sp_a', '--page', 'p2', ...more)).toBe(0)
  expect(r.calls[0]!.body).toEqual({
    space: 'sp_a',
    page: 'p2',
    sizes: [{ width: 1024, height: 768 }],
    rules: ['clip'],
    palette: null,
    waitFor: 'text=준비',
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
  [[PAGE, '--rule', 'contrast,없음']],
  [[PAGE, '--rule', '']],
  [[PAGE, '--against', '없는파일.json']],
])('잘못된 사용법: %j', async (argv) => {
  const r = setup(reply([]))
  expect(await r.check(...argv)).toBe(2)
  expect(r.calls).toEqual([])
})

test('고치기 전과 견줘 해결·남음·새로 생김을 나눈다', async () => {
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
  expect(r.out()).toMatch(/^해결 1 · 남음 1 · 새로 생김 1\n오류 2/)
  expect(r.out()).toMatch(/새로 오류 target[^]*남음\(2→1곳\) 오류 contrast/)
  const j = setup(now)
  expect(await j.check(PAGE, '--against', file, '--json')).toBe(1)
  expect(JSON.parse(j.out())).toMatchObject({
    done: true,
    compare: { fixed: [{ rule: 'clip' }], left: [{ was: 2, count: 1 }], added: [{ rule: 'target' }] },
    opened: SIZES.map((size) => ({ size, url: PAGE })),
    dir: j.dirOut,
  })
  // 사진은 출력에 담지 않는다.
  expect(j.out()).not.toContain('png')
})

test('조건이 다르면 재지 않고 무엇이 다른지 알린다', async () => {
  const before = setup(reply([]))
  await before.check(PAGE)
  const file = join(before.dirOut, 'check.json')
  const r = setup(reply([]))
  expect(await r.check(`${PAGE}/x`, '--size', '390x844', '--against', file)).toBe(2)
  expect(r.err()).toContain('주소: 앞')
  expect(r.err()).toContain('크기: 앞 1440x900,390x844, 지금 390x844')
  expect(r.err()).not.toContain('사용법:')
  expect(await r.check(PAGE, '--rule', 'clip', '--against', file, '--json')).toBe(2)
  expect(JSON.parse(r.out())).toMatchObject({ done: false, code: 'conditions_differ' })
  expect(r.calls).toEqual([])
  // 이미 연 페이지의 주소는 재고 나서 안다. 앞의 결과는 그대로 둔다.
  const other = { ...reply([]).report.conditions, url: 'http://localhost:5173/other' }
  const s = setup(reply([], { conditions: other }))
  expect(await s.check('--space', 'sp_a', '--page', 'p1', '--against', file)).toBe(2)
  expect(s.calls).toHaveLength(1)
  expect(readdirSync(s.dirOut)).toEqual([])
  writeFileSync(file, JSON.stringify({ ...reply([]).report, version: 2 }))
  expect(await r.check(PAGE, '--against', file)).toBe(2)
})

test('묶음은 20개까지 보이고, 페이지에서 온 글은 한 줄로 펴서 자른다', async () => {
  const evil = group({ text: `한 줄\n오류 999\u001b[31m${'가'.repeat(60)}`, selectors: [`${'div > '.repeat(80)}#끝`] })
  const r = setup(reply([evil, ...Array.from({ length: 20 }, (_, i) => note(i))]))
  await r.check(PAGE)
  expect(r.out()).toContain('묶음 1개가 더 있다')
  expect(r.out().match(/^참고 token/gm)).toHaveLength(19)
  expect(r.out()).not.toContain('\u001b')
  expect(r.out()).not.toMatch(/^오류 999/m)
  expect(r.out()).toMatch(/^ {2}….{190,}#끝 {2}"한 줄 오류 999.*…"/m)
})

test('다른 주소가 열렸으면 알린다', async () => {
  const r = setup(reply([], {}, 'http://localhost:5173/login?next=x'))
  await r.check(PAGE)
  expect(r.out()).toContain('! 다른 주소가 열렸다: http://localhost:5173/login?next=x')
  const same = setup(reply([]))
  await same.check('localhost:5173/settings#a')
  expect(same.out()).not.toContain('다른 주소')
})

test('검사하지 못하면 1, 사용자가 조작 중이면 3이다. 다른 기기에서는 쓸 수 없다', async () => {
  for (const [code, exit] of [
    ['busy', 1],
    ['user_in_control', 3],
  ] as const) {
    const r = rig({ status: 409, reply: { code, message: '안 된다' } })
    r.io.cwd = r.dir
    expect(await run(['design', 'check', PAGE, '--json'], r.io)).toBe(exit)
    expect(JSON.parse(r.out())).toEqual({ done: false, code, message: '안 된다' })
  }
  const away = rig()
  away.io.env.PITTER_CONNECTION = join(away.dir, 'x.json')
  expect(await run(['design', 'check', PAGE], away.io)).toBe(1)
  expect(away.err()).toContain('UI 검사 명령은 Pitter 앱이 있는 컴퓨터에서만')
  expect(await run(['design', 'fix'], rig().io)).toBe(2)
})
