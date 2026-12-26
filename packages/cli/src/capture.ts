import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  CAPTURE_MENUS,
  captureCount,
  CaptureStep,
  CliCaptured,
  CliCaptureMenu,
  CliCaptureScreens,
  CliCaptureShot,
  SKINS,
  type DesignSize,
  type MenuLine,
} from '@pitter/protocol'
import { ko } from 'zod/locales'
import { args, filled, flat, json, text, UsageError } from './args.js'
import { call, CliError } from './client.js'
import type { Io } from './run.js'
import { sizeOf } from './size.js'

/** 앞의 캡처를 기다리는 시간까지 본다. fetch가 기다려 주는 5분보다 짧다. */
const SHOT_MS = 280_000

const sizeText = (s: DesignSize) => `${s.width}×${s.height}`

function choice<const T extends string>(name: string, value: string | undefined, all: readonly T[]): T | undefined {
  if (value === undefined) return undefined
  const found = all.find((v) => v === value)
  if (!found) throw new UsageError(`--${name}은 ${all.join(', ')} 가운데 고른다: ${value || '(빈 값)'}`)
  return found
}

/** 동작 파일을 읽는다. 서버에 보내기 전에 몇 번째 동작이 틀렸는지 알린다. */
function stepsOf(path: string): CaptureStep[] {
  let list: unknown
  try {
    list = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    throw new UsageError(
      `--steps 파일을 읽을 수 없다: ${path}(${(e as NodeJS.ErrnoException).code ?? 'JSON이 아니다'})`,
    )
  }
  if (!Array.isArray(list)) throw new UsageError(`--steps 파일에는 동작의 배열을 적는다: ${path}`)
  const steps = list.map((v, i) => {
    const step = CaptureStep.safeParse(v, { error: ko().localeError })
    if (step.success) return step.data
    const why = step.error.issues.map((x) => [x.path.join('.'), x.message].filter(Boolean).join(' ')).join('; ')
    throw new UsageError(`${i + 1}번째 동작이 틀렸다: ${why}`)
  })
  const all = CliCaptureShot.shape.steps.safeParse(steps, { error: ko().localeError })
  if (!all.success) throw new UsageError(all.error.issues.map((x) => x.message).join('; '))
  return steps
}

/** 사진을 쓸 자리. .png로 끝나면 파일, 아니면 폴더다. 있는 파일은 덮어쓰지 않는다. */
function places(out: string | undefined, screen: string, count: number, io: Io): string[] {
  const names = Array.from({ length: count }, (_, i) => `${String(i + 1).padStart(2, '0')}.png`)
  if (out === undefined) {
    const dir = mkdtempSync(join(tmpdir(), 'pitter-capture-'))
    return count === 1 ? [join(dir, `${screen}.png`)] : names.map((n) => join(dir, n))
  }
  const at = resolve(io.cwd, out)
  const file = at.toLowerCase().endsWith('.png')
  if (file && count > 1) throw new UsageError(`사진이 ${count}장이라 --out에 폴더를 준다: ${out}`)
  const files = file ? [at] : names.map((n) => join(at, n))
  const taken = files.find((f) => existsSync(f))
  if (taken) throw new UsageError(`이미 있는 파일이라 덮어쓰지 않는다: ${taken}`)
  try {
    mkdirSync(dirname(files[0]!), { recursive: true })
  } catch (e) {
    throw new CliError(`폴더를 만들 수 없다(${(e as NodeJS.ErrnoException).code}): ${dirname(files[0]!)}`)
  }
  return files
}

async function shot(argv: string[], io: Io): Promise<void> {
  const { values, positionals } = args(
    argv,
    { size: text, lang: text, skin: text, theme: text, steps: text, out: text, json },
    1,
  )
  const screen = filled('화면', positionals[0])!
  // 화면 이름은 파일 이름으로도 쓴다.
  if (!/^[a-z][a-z0-9-]*$/.test(screen))
    throw new UsageError(`화면 이름이 아니다: ${screen}. pitter capture screens로 본다.`)
  const size = values.size === undefined ? undefined : sizeOf(values.size)
  const lang = choice('lang', values.lang, ['ko', 'en'])
  const skin = choice('skin', values.skin, SKINS)
  const theme = choice('theme', values.theme, ['dark', 'light'])
  const steps = values.steps === undefined ? [] : stepsOf(resolve(io.cwd, filled('steps', values.steps)!))
  const files = places(filled('out', values.out), screen, captureCount({ steps }), io)
  const r = await call(
    io,
    'POST',
    '/capture/shot',
    CliCaptured,
    { screen, steps, ...(size && { size }), ...(lang && { lang }), ...(skin && { skin }), ...(theme && { theme }) },
    SHOT_MS,
  )
  if (r.shots.length !== files.length) throw new CliError('Pitter 서버가 다른 수의 사진을 보냈다.')
  try {
    r.shots.forEach((s, i) => writeFileSync(files[i]!, Buffer.from(s.png, 'base64'), { flag: 'wx' }))
  } catch (e) {
    throw new CliError(`사진을 쓸 수 없다(${(e as NodeJS.ErrnoException).code}): ${dirname(files[0]!)}`)
  }
  const shots = r.shots.map(({ at }, i) => ({ file: files[i]!, at }))
  if (values.json) {
    io.out(`${JSON.stringify({ screen: r.screen, name: r.name, size: r.size, shots })}\n`)
    return
  }
  const about = `(${sizeText(r.size)}, ${flat(r.name)})`
  io.out(
    shots.map((s) => `찍음: ${s.file} ${about}${shots.length > 1 ? ` ${(s.at / 1000).toFixed(1)}초` : ''}\n`).join('') +
      '예시 데이터로 연 화면이다. 실제 기기의 상태가 아니다.\n',
  )
}

async function screens(argv: string[], io: Io): Promise<void> {
  const { values } = args(argv, { json }, 0)
  const r = await call(io, 'GET', '/capture/screens', CliCaptureScreens)
  if (values.json) io.out(`${JSON.stringify(r)}\n`)
  else io.out(r.screens.map((s) => `${flat(s.id)}  ${flat(s.name.ko)}  ${sizeText(s.size)}\n`).join(''))
}

const menuText = (all: MenuLine[], depth = 0): string =>
  all
    .map(
      (m) =>
        `${'  '.repeat(depth)}${m.checked === undefined ? '' : m.checked ? '[x] ' : '[ ] '}${flat(m.label)}` +
        `${m.keys ? `  ${m.keys}` : ''}${m.enabled ? '' : '  (꺼짐)'}\n${menuText(m.items ?? [], depth + 1)}`,
    )
    .join('')

async function menu(argv: string[], io: Io): Promise<void> {
  const { values, positionals } = args(argv, { lang: text, json }, 1)
  const which = CAPTURE_MENUS.find((m) => m === positionals[0])
  if (!which) throw new UsageError(`메뉴는 ${CAPTURE_MENUS.join(', ')} 가운데 고른다: ${positionals[0]}`)
  const lang = choice('lang', values.lang, ['ko', 'en']) ?? 'ko'
  const r = await call(io, 'GET', `/capture/menu/${which}?lang=${lang}`, CliCaptureMenu)
  io.out(values.json ? `${JSON.stringify(r)}\n` : menuText(r.menu))
}

/** Pitter 화면을 예시 데이터로 찍는다. 켜 둔 창은 건드리지 않는다. */
export async function capture(command: string | undefined, argv: string[], io: Io): Promise<0> {
  const run = { shot, screens, menu }[command ?? '']
  if (!run) throw new UsageError(`모르는 캡처 명령: ${command ?? '(없음)'}`)
  await run(argv, io)
  return 0
}
