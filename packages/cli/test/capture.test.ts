import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig } from './helpers.js'

const BASE = 'http://127.0.0.1:47800/cli/v1/capture'
const b64 = (s: string) => Buffer.from(s).toString('base64')
const reply = (...at: number[]) => ({
  screen: 'settings',
  name: '설정',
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

test('한 장을 찍어 파일로 쓰고, 예시 데이터임을 알린다', async () => {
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
  expect(t.out()).toBe(`찍음: ${file} (1440×900, 설정)\n예시 데이터로 연 화면이다. 실제 기기의 상태가 아니다.\n`)
})

test('여러 장이면 폴더에 차례로 쓰고 시각을 준다', async () => {
  const t = setup(reply(400, 2100), [shot, { do: 'click', target: 'text=다음' }])
  expect(await t.shot('settings', '--steps', 's.json', '--out', 'out', '--json')).toBe(0)
  const files = ['01.png', '02.png'].map((f) => join(t.dir, 'out', f))
  expect(files.map((f) => readFileSync(f, 'utf8'))).toEqual(['PNG400', 'PNG2100'])
  expect(JSON.parse(t.out())).toEqual({
    screen: 'settings',
    name: '설정',
    size: { width: 1440, height: 900 },
    shots: [
      { file: files[0], at: 400 },
      { file: files[1], at: 2100 },
    ],
  })
})

test('--out이 없으면 임시 폴더에 쓴다', async () => {
  const t = setup()
  expect(await t.shot('settings', '--json')).toBe(0)
  const [{ file }] = (JSON.parse(t.out()) as { shots: [{ file: string }] }).shots
  expect(file).toMatch(/pitter-capture-[^/\\]+[/\\]settings\.png$/)
  expect(existsSync(file)).toBe(true)
})

test.each<[string, string[], unknown, string]>([
  ['JSON이 아닌 동작 파일', ['--steps', 's.json'], '[', 'JSON이 아니다'],
  ['없는 동작 파일', ['--steps', 'none.json'], undefined, 'ENOENT'],
  ['배열이 아닌 동작 파일', ['--steps', 's.json'], {}, '배열'],
  ['모르는 동작', ['--steps', 's.json'], [shot, { do: 'evaluate', code: '1' }], '2번째 동작이 틀렸다: 쓸 수 있는 동작'],
  ['너무 많은 사진', ['--steps', 's.json'], Array.from({ length: 13 }, () => shot), '12장까지'],
  ['여러 장인데 파일을 준 것', ['--steps', 's.json', '--out', 'a.png'], [shot, shot], '폴더를 준다'],
  ['있는 파일', ['--out', 'have.png'], undefined, '덮어쓰지 않는다'],
  ['모르는 크기', ['--size', '10x10'], undefined, '1440x900처럼'],
  ['모르는 스킨', ['--skin', 'none'], undefined, '가운데 고른다'],
])('찍기 전에 거절한다: %s', async (_name, argv, steps, why) => {
  const t = setup(reply(1), steps)
  writeFileSync(join(t.dir, 'have.png'), '원래')
  expect(await t.shot('settings', ...argv)).toBe(2)
  expect(t.err()).toContain(why)
  expect(t.calls).toEqual([])
  expect(readFileSync(join(t.dir, 'have.png'), 'utf8')).toBe('원래')
})

test('경로 같은 화면 이름은 보내지 않는다', async () => {
  const t = setup()
  expect(await t.shot('../x')).toBe(2)
  expect(t.calls).toEqual([])
})

test('서버가 거절하면 이유를 알리고 파일을 만들지 않는다', async () => {
  const t = rig({ status: 404, reply: { code: 'not_found', message: '모르는 화면: x. 쓸 수 있는 화면: home' } })
  t.io.cwd = t.dir
  expect(await run(['capture', 'shot', 'x', '--out', 'x.png'], t.io)).toBe(1)
  expect(t.err()).toContain('쓸 수 있는 화면: home')
  expect(readdirSync(t.dir)).not.toContain('x.png')
})

test('화면 목록과 메뉴를 글로 낸다', async () => {
  const list = rig()
  expect(await run(['capture', 'screens'], list.io)).toBe(0)
  expect(list.out()).toBe('settings  설정  1440×900\n')
  const items = [
    { label: '설정…', keys: 'CmdOrCtrl+,', enabled: true },
    { label: '창을 닫으면 트레이에 유지', enabled: false, checked: true },
  ]
  const menu = rig({ reply: { menu: [{ label: 'Pitter', enabled: true, items }] } })
  expect(await run(['capture', 'menu', 'app', '--lang', 'en'], menu.io)).toBe(0)
  expect(menu.calls[0]!.url).toBe(`${BASE}/menu/app?lang=en`)
  expect(menu.out()).toBe('Pitter\n  설정…  CmdOrCtrl+,\n  [x] 창을 닫으면 트레이에 유지  (꺼짐)\n')
  expect(await run(['capture', 'menu', 'none'], rig().io)).toBe(2)
  expect(await run(['capture', 'record'], rig().io)).toBe(2)
})
