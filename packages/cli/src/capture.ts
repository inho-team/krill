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

/** Includes waiting for earlier captures. Shorter than fetch's 5 minute limit. */
const SHOT_MS = 280_000

const sizeText = (s: DesignSize) => `${s.width}×${s.height}`

function choice<const T extends string>(name: string, value: string | undefined, all: readonly T[]): T | undefined {
  if (value === undefined) return undefined
  const found = all.find((v) => v === value)
  if (!found) throw new UsageError(`--${name} must be one of ${all.join(', ')}: ${value || '(empty)'}`)
  return found
}

/** Reads the steps file and names a wrong step before anything is sent. */
function stepsOf(path: string): CaptureStep[] {
  let list: unknown
  try {
    list = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    throw new UsageError(`Cannot read the --steps file: ${path} (${(e as NodeJS.ErrnoException).code ?? 'not JSON'})`)
  }
  if (!Array.isArray(list)) throw new UsageError(`The --steps file must hold an array of steps: ${path}`)
  const steps = list.map((v, i) => {
    const step = CaptureStep.safeParse(v, { error: ko().localeError })
    if (step.success) return step.data
    const why = step.error.issues.map((x) => [x.path.join('.'), x.message].filter(Boolean).join(' ')).join('; ')
    throw new UsageError(`Step ${i + 1} is wrong: ${why}`)
  })
  const all = CliCaptureShot.shape.steps.safeParse(steps, { error: ko().localeError })
  if (!all.success) throw new UsageError(all.error.issues.map((x) => x.message).join('; '))
  return steps
}

/** Where to write the pictures: a file if it ends in .png, otherwise a folder. Existing files are never overwritten. */
function places(out: string | undefined, screen: string, count: number, io: Io): string[] {
  const names = Array.from({ length: count }, (_, i) => `${String(i + 1).padStart(2, '0')}.png`)
  if (out === undefined) {
    const dir = mkdtempSync(join(tmpdir(), 'pitter-capture-'))
    return count === 1 ? [join(dir, `${screen}.png`)] : names.map((n) => join(dir, n))
  }
  const at = resolve(io.cwd, out)
  const file = at.toLowerCase().endsWith('.png')
  if (file && count > 1) throw new UsageError(`There are ${count} pictures, so --out must be a folder: ${out}`)
  const files = file ? [at] : names.map((n) => join(at, n))
  const taken = files.find((f) => existsSync(f))
  if (taken) throw new UsageError(`The file already exists and is not overwritten: ${taken}`)
  try {
    mkdirSync(dirname(files[0]!), { recursive: true })
  } catch (e) {
    throw new CliError(`Cannot create the folder (${(e as NodeJS.ErrnoException).code}): ${dirname(files[0]!)}`)
  }
  return files
}

async function shot(argv: string[], io: Io): Promise<void> {
  const { values, positionals } = args(
    argv,
    { size: text, lang: text, skin: text, theme: text, steps: text, out: text, json },
    1,
  )
  const screen = filled('screen', positionals[0])!
  // The screen name is also used as a file name.
  if (!/^[a-z][a-z0-9-]*$/.test(screen))
    throw new UsageError(`Not a screen name: ${screen}. See pitter capture screens.`)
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
  if (r.shots.length !== files.length) throw new CliError('The Pitter server sent a different number of pictures.')
  try {
    r.shots.forEach((s, i) => writeFileSync(files[i]!, Buffer.from(s.png, 'base64'), { flag: 'wx' }))
  } catch (e) {
    throw new CliError(`Cannot write the pictures (${(e as NodeJS.ErrnoException).code}): ${dirname(files[0]!)}`)
  }
  const shots = r.shots.map(({ at }, i) => ({ file: files[i]!, at }))
  if (values.json) {
    io.out(`${JSON.stringify({ screen: r.screen, name: r.name, size: r.size, shots })}\n`)
    return
  }
  const about = `(${sizeText(r.size)}, ${flat(r.name)})`
  io.out(
    shots.map((s) => `Saved: ${s.file} ${about}${shots.length > 1 ? ` ${(s.at / 1000).toFixed(1)}s` : ''}\n`).join('') +
      'This screen shows sample data, not the state of a real device.\n',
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
        `${m.keys ? `  ${m.keys}` : ''}${m.enabled ? '' : '  (off)'}\n${menuText(m.items ?? [], depth + 1)}`,
    )
    .join('')

async function menu(argv: string[], io: Io): Promise<void> {
  const { values, positionals } = args(argv, { lang: text, json }, 1)
  const which = CAPTURE_MENUS.find((m) => m === positionals[0])
  if (!which) throw new UsageError(`Choose a menu (${CAPTURE_MENUS.join(', ')}): ${positionals[0]}`)
  const lang = choice('lang', values.lang, ['ko', 'en']) ?? 'ko'
  const r = await call(io, 'GET', `/capture/menu/${which}?lang=${lang}`, CliCaptureMenu)
  io.out(values.json ? `${JSON.stringify(r)}\n` : menuText(r.menu))
}

/** Takes pictures of Pitter with sample data. The running window is not touched. */
export async function capture(command: string | undefined, argv: string[], io: Io): Promise<0> {
  const run = { shot, screens, menu }[command ?? '']
  if (!run) throw new UsageError(`Unknown capture command: ${command ?? '(none)'}`)
  await run(argv, io)
  return 0
}
