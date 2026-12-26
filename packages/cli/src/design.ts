import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { compare, differing, readPalette, sizeName, type Comparison } from '@pitter/design'
import {
  CliDesignChecked,
  DESIGN_RULES,
  DESIGN_SIZES_MAX,
  DesignReport,
  DesignRule,
  DesignSize,
  type CliDesignCheck,
  type DesignConditions,
  type DesignGroup,
} from '@pitter/protocol'
import { args, filled, flat, json, required, text, UsageError } from './args.js'
import { call, CliError, isWaiting } from './client.js'
import type { Io } from './run.js'

const SIZES = '1440x900,390x844'
const GROUPS_MAX = 20
const PALETTE_MAX = 500
/** Includes the time to open four sizes and to wait for an earlier check. Shorter than the 5 minutes fetch waits. */
const CHECK_MS = 280_000
const LEVEL = { error: 'error', warn: 'warning', note: 'note' } as const
const CONDITION = { url: 'address', sizes: 'sizes', rules: 'rules', palette: 'DESIGN.md colors' } as const

/** The conditions differ from the earlier check, so they cannot be compared (exit code 2). */
class Differs extends Error {}

const list = (s: string) => s.split(',').map((v) => v.trim())

function sizesOf(s: string): DesignSize[] {
  const all = list(s).map((v) => {
    const m = /^(\d+)x(\d+)$/.exec(v)
    const size = DesignSize.safeParse({ width: Number(m?.[1]), height: Number(m?.[2]) })
    if (!size.success)
      throw new UsageError(`Write --size like 1440x900. Width 280–3840, height 400–2400: ${v || '(empty)'}`)
    return size.data
  })
  if (all.length > DESIGN_SIZES_MAX) throw new UsageError(`--size takes up to ${DESIGN_SIZES_MAX} sizes.`)
  if (new Set(all.map(sizeName)).size < all.length) throw new UsageError('--size has the same size twice.')
  return all
}

function rulesOf(s: string | undefined): DesignRule[] {
  if (s === undefined) return [...DESIGN_RULES]
  const all = list(s).map((v) => {
    const rule = DesignRule.safeParse(v)
    if (!rule.success) throw new UsageError(`Unknown rule: ${v || '(empty)'}. Use one of ${DESIGN_RULES.join(', ')}.`)
    return rule.data
  })
  return [...new Set(all)]
}

/** Searches from the calling folder up to the top of the repository. Outside a repository, looks only in that folder. */
function findDesign(cwd: string): string | undefined {
  const dirs = [resolve(cwd)]
  while (dirname(dirs.at(-1)!) !== dirs.at(-1)) dirs.push(dirname(dirs.at(-1)!))
  const top = dirs.findIndex((d) => existsSync(join(d, '.git')))
  return dirs
    .slice(0, top < 0 ? 1 : top + 1)
    .map((d) => join(d, 'DESIGN.md'))
    .find((f) => existsSync(f))
}

function paletteOf(file: string): string[] {
  let body: string
  try {
    body = readFileSync(file, 'utf8')
  } catch (e) {
    throw new UsageError(`Cannot read DESIGN.md: ${file} (${(e as NodeJS.ErrnoException).code})`)
  }
  let colors: string[]
  try {
    colors = readPalette(body)
  } catch (e) {
    throw new CliError(`${file}: ${(e as Error).message} To skip the color check, leave token out of --rule.`)
  }
  if (colors.length > PALETTE_MAX) throw new CliError(`${file}: more than ${PALETTE_MAX} colors.`)
  return colors
}

/** Decides the colors to compare with. Without a reference file, drops token and says so. */
function basis(rules: DesignRule[], given: string | undefined, chosen: boolean, io: Io) {
  if (!rules.includes('token')) return { rules, palette: null, file: undefined }
  const file = given === undefined ? findDesign(io.cwd) : resolve(io.cwd, given)
  if (file) return { rules, palette: paletteOf(file), file }
  if (chosen) throw new UsageError('The token rule needs DESIGN.md. Give the file with --design.')
  io.err('No DESIGN.md, so the token rule was left out.\n')
  return { rules: rules.filter((r) => r !== 'token'), palette: null, file: undefined }
}

function previous(path: string): DesignReport {
  let body: unknown
  try {
    body = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    throw new UsageError(`Cannot read the --against file: ${path} (${code ?? 'not JSON'})`)
  }
  const r = DesignReport.safeParse(body)
  if (!r.success) throw new UsageError(`Give --against a check.json written by pitter design check: ${path}`)
  return r.data
}

function same(before: DesignConditions, now: Partial<DesignConditions>): void {
  const names = differing(before, now)
  if (!names.length) return
  const show = (k: keyof DesignConditions, c: Partial<DesignConditions>) =>
    k === 'palette' ? (c.palette ? `${c.palette.length} colors` : 'none') : flat([c[k]].flat().join(','))
  throw new Differs(
    `The conditions differ, so the results cannot be compared. ${names
      .map((k) => `${CONDITION[k]}: before ${show(k, before)}, now ${show(k, now)}`)
      .join(' · ')}. Run it again with the same conditions, or start a new check without --against.`,
  )
}

const cut = (s: string, max: number) => {
  const all = [...flat(s)]
  return all.length > max ? `${all.slice(0, max).join('')}…` : all.join('')
}
/** The end of a selector identifies the element. */
const tail = (s: string) => {
  const all = [...flat(s)]
  return all.length > 200 ? `…${all.slice(-200).join('')}` : all.join('')
}
const sizesText = (s: string[]) => s.join(', ').replaceAll('x', '×')

function groupText(g: DesignGroup, mark = ''): string {
  const words = cut(g.text, 40)
  const more = g.count > 1 ? `  and ${g.count - 1} more` : ''
  return (
    `${mark}${LEVEL[g.level]} ${g.rule}  ${cut(g.value, 100)}  ${flat(g.message)}\n` +
    `  ${tail(g.selectors[0]!)}${words ? `  "${words}"` : ''}${more}  [${sizesText(g.sizes)}]\n`
  )
}

function groupsText(all: string[]): string {
  const rest = all.length - GROUPS_MAX
  return (
    all.slice(0, GROUPS_MAX).join('') +
    (rest > 0 ? `… and ${rest} more groups. All of them are in the result file.\n` : '')
  )
}

const unknownCount = ({ focus, ...n }: DesignReport['unknown']) =>
  Object.values(n).reduce((a, b) => a + b, 0) + (focus ? 1 : 0)

function unknownText({ unknown: u, ignored }: DesignReport): string {
  const parts = [
    u.contrast && `${u.contrast} text with unknown background`,
    u.token && `${u.token} unreadable colors`,
    u.frames && `${u.frames} frames from other origins`,
    u.canvas && `${u.canvas} canvas`,
    u.nodes && `${u.nodes} elements skipped because there were too many`,
    u.focus && 'focus not fully checked',
  ].filter(Boolean)
  return (
    (parts.length ? `Could not judge: ${parts.join(' · ')}\n` : '') + (ignored ? `Hidden by marks: ${ignored}\n` : '')
  )
}

type Compared = Exclude<Comparison, { differs: unknown }>
type Done = {
  report: DesignReport
  shots: CliDesignChecked['shots']
  against: Compared | undefined
  asked: string | undefined
  basis: string
  dir: string
}

/** Tells when the address changed. Keeps a sign-in screen from being measured and read as a pass. */
function movedText({ shots, asked }: Done): string {
  if (asked === undefined) return ''
  const landed = [...new Set(shots.map((s) => s.url))].filter((u) => !sameAddress(asked, u))
  return landed.map((u) => `! A different address opened: ${cut(u, 200)}\n`).join('')
}
function sameAddress(asked: string, landed: string): boolean {
  const at = URL.parse(asked)?.host ? URL.parse(asked) : URL.parse(`http://${asked}`)
  const to = URL.parse(landed)
  // If the address was given without http, it may open as https.
  return !!at && !!to && at.host === to.host && at.pathname === to.pathname && at.search === to.search
}

function human(d: Done): string {
  const { report: r, against } = d
  const count = (l: DesignGroup['level']) => r.groups.filter((g) => g.level === l).length
  const head =
    `errors ${count('error')} · warnings ${count('warn')} · notes ${count('note')} · could not judge ${unknownCount(r.unknown)}\n` +
    `Conditions: ${sizesText(r.conditions.sizes)} · colors from: ${d.basis}\n${movedText(d)}`
  const body = against
    ? [
        ...against.added.map((g) => groupText(g, 'new ')),
        ...against.left.map((g) => groupText(g, g.was === g.count ? 'left ' : `left (${g.was}→${g.count}) `)),
      ]
    : r.groups.map((g) => groupText(g))
  return (
    (against ? `fixed ${against.fixed.length} · left ${against.left.length} · new ${against.added.length}\n` : '') +
    head +
    (body.length ? `\n${groupsText(body)}` : '') +
    `\n${unknownText(r)}Result: ${join(d.dir, 'check.json')}\n`
  )
}

function folder(out: string | undefined, io: Io): string {
  if (out === undefined) return mkdtempSync(join(tmpdir(), 'pitter-design-'))
  const dir = resolve(io.cwd, out)
  try {
    mkdirSync(dir, { recursive: true })
  } catch (e) {
    throw new CliError(`Cannot create the result folder (${(e as NodeJS.ErrnoException).code}): ${dir}`)
  }
  return dir
}

function save(dir: string, r: CliDesignChecked): void {
  try {
    for (const s of r.shots) {
      const size = /^\d+x\d+$/.exec(s.size)?.[0]
      if (!size) throw new CliError('The Pitter server sent an unknown size.')
      writeFileSync(join(dir, `${size}.png`), Buffer.from(s.png, 'base64'))
    }
    writeFileSync(join(dir, 'check.json'), `${JSON.stringify(r.report, null, 2)}\n`)
  } catch (e) {
    if (e instanceof CliError) throw e
    throw new CliError(`Cannot write the result (${(e as NodeJS.ErrnoException).code}): ${dir}`)
  }
}

const OPTIONS = {
  space: text,
  page: text,
  size: text,
  'wait-for': text,
  design: text,
  rule: text,
  against: text,
  out: text,
  json,
} as const

type Read = ReturnType<typeof readArgs>
function readArgs(argv: string[]) {
  const { values, positionals } = args(argv, OPTIONS, 0, 1)
  for (const k of ['size', 'wait-for', 'design', 'rule', 'against', 'out'] as const) filled(k, values[k])
  const [url] = positionals
  if ((url === undefined) === (values.space === undefined))
    throw new UsageError('Give either an address to check or --space.')
  if (url !== undefined && values.page !== undefined) throw new UsageError('Use --page together with --space.')
  if (url !== undefined) return { values, url: filled('address', url)!, at: { url } }
  const page = required('page', values.page)
  if (!/^p[1-9]\d*$/.test(page)) throw new UsageError(`Not a page name: ${page}. Write it like p1.`)
  return { values, url: undefined, at: { space: required('space', values.space), page } }
}

async function measure({ values, url, at }: Read, io: Io): Promise<Done> {
  const sizes = sizesOf(values.size ?? SIZES)
  const chosen = rulesOf(values.rule)
  const before = values.against === undefined ? undefined : previous(resolve(io.cwd, values.against))
  const { rules, palette, file } = basis(chosen, values.design, values.rule !== undefined, io)
  const now = { ...(url === undefined ? {} : { url }), sizes: sizes.map(sizeName), rules, palette }
  // If they cannot be compared, says so before measuring.
  if (before) same(before.conditions, now)
  const dir = folder(values.out, io)
  const wait = values['wait-for']
  const body: CliDesignCheck = { ...at, sizes, rules, palette, ...(wait === undefined ? {} : { waitFor: wait }) }
  const r = await call(io, 'POST', '/design/check', CliDesignChecked, body, CHECK_MS)
  // The address of an already open page is known only after measuring. Checks before overwriting the earlier result.
  if (before) same(before.conditions, r.report.conditions)
  save(dir, r)
  const against = before && (compare(before, r.report) as Compared)
  const using = file ?? (chosen.includes('token') ? 'none (no DESIGN.md)' : 'not checked')
  return { ...r, against, asked: url, basis: using, dir }
}

/** Checks a screen. 0 no errors, 1 errors found or could not check, 2 incorrect use or cannot be compared, 3 the user is in control. */
async function check(argv: string[], io: Io): Promise<0 | 1 | 2 | 3> {
  const read = readArgs(argv)
  const asJson = read.values.json
  const failed = (code: string, message: string) => {
    if (asJson) io.out(`${JSON.stringify({ done: false, code, message })}\n`)
    else io.err(`${flat(message)}\n`)
  }
  let done: Done
  try {
    done = await measure(read, io)
  } catch (e) {
    if (e instanceof Differs) {
      failed('conditions_differ', e.message)
      return 2
    }
    if (!(e instanceof CliError)) throw e
    // The instructions decide what to do by the code.
    failed(e.code ?? 'failed', e.code && !asJson ? `${e.message} (${e.code})` : e.message)
    return isWaiting(e.code) ? 3 : 1
  }
  const { report, against, dir, shots } = done
  const opened = shots.map(({ size, url }) => ({ size, url }))
  if (asJson)
    io.out(`${JSON.stringify({ done: true, report, ...(against ? { compare: against } : {}), opened, dir })}\n`)
  else io.out(human(done))
  return report.groups.some((g) => g.level === 'error') ? 1 : 0
}

export async function design(command: string | undefined, argv: string[], io: Io): Promise<0 | 1 | 2 | 3> {
  if (command !== 'check') throw new UsageError(`Unknown design command: ${command ?? '(none)'}`)
  return check(argv, io)
}
