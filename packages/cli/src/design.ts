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
/** 크기 넷을 여는 시간과 앞의 검사를 기다리는 시간까지 본다. fetch가 기다려 주는 5분보다 짧다. */
const CHECK_MS = 280_000
const LEVEL = { error: '오류', warn: '경고', note: '참고' } as const
const CONDITION = { url: '주소', sizes: '크기', rules: '규칙', palette: 'DESIGN.md의 색' } as const

/** 앞의 검사와 조건이 달라 견줄 수 없다(종료 코드 2). */
class Differs extends Error {}

const list = (s: string) => s.split(',').map((v) => v.trim())

function sizesOf(s: string): DesignSize[] {
  const all = list(s).map((v) => {
    const m = /^(\d+)x(\d+)$/.exec(v)
    const size = DesignSize.safeParse({ width: Number(m?.[1]), height: Number(m?.[2]) })
    if (!size.success)
      throw new UsageError(`--size는 1440x900처럼 적는다. 폭 280–3840, 높이 400–2400이다: ${v || '(빈 값)'}`)
    return size.data
  })
  if (all.length > DESIGN_SIZES_MAX) throw new UsageError(`--size는 ${DESIGN_SIZES_MAX}개까지다.`)
  if (new Set(all.map(sizeName)).size < all.length) throw new UsageError('--size에 같은 크기가 있다.')
  return all
}

function rulesOf(s: string | undefined): DesignRule[] {
  if (s === undefined) return [...DESIGN_RULES]
  const all = list(s).map((v) => {
    const rule = DesignRule.safeParse(v)
    if (!rule.success) throw new UsageError(`모르는 규칙: ${v || '(빈 값)'}. ${DESIGN_RULES.join(', ')} 가운데 적는다.`)
    return rule.data
  })
  return [...new Set(all)]
}

/** 부른 폴더에서 저장소 맨 위까지 찾는다. 저장소가 아니면 그 폴더만 본다. */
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
    throw new UsageError(`DESIGN.md를 읽을 수 없다: ${file}(${(e as NodeJS.ErrnoException).code})`)
  }
  let colors: string[]
  try {
    colors = readPalette(body)
  } catch (e) {
    throw new CliError(`${file}: ${(e as Error).message} 색을 보지 않으려면 --rule에서 token을 뺀다.`)
  }
  if (colors.length > PALETTE_MAX) throw new CliError(`${file}: 색이 ${PALETTE_MAX}개를 넘는다.`)
  return colors
}

/** 견줄 색을 정한다. 기준 파일이 없으면 token을 빼고 그 사실을 알린다. */
function basis(rules: DesignRule[], given: string | undefined, chosen: boolean, io: Io) {
  if (!rules.includes('token')) return { rules, palette: null, file: undefined }
  const file = given === undefined ? findDesign(io.cwd) : resolve(io.cwd, given)
  if (file) return { rules, palette: paletteOf(file), file }
  if (chosen) throw new UsageError('token 규칙에는 DESIGN.md가 필요하다. --design으로 파일을 준다.')
  io.err('DESIGN.md가 없어 token 규칙을 뺐다.\n')
  return { rules: rules.filter((r) => r !== 'token'), palette: null, file: undefined }
}

function previous(path: string): DesignReport {
  let body: unknown
  try {
    body = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    throw new UsageError(`--against 파일을 읽을 수 없다: ${path}(${code ?? 'JSON이 아니다'})`)
  }
  const r = DesignReport.safeParse(body)
  if (!r.success) throw new UsageError(`--against에는 pitter design check가 쓴 check.json을 준다: ${path}`)
  return r.data
}

function same(before: DesignConditions, now: Partial<DesignConditions>): void {
  const names = differing(before, now)
  if (!names.length) return
  const show = (k: keyof DesignConditions, c: Partial<DesignConditions>) =>
    k === 'palette' ? (c.palette ? `${c.palette.length}개` : '없음') : flat([c[k]].flat().join(','))
  throw new Differs(
    `조건이 달라 견줄 수 없다. ${names
      .map((k) => `${CONDITION[k]}: 앞 ${show(k, before)}, 지금 ${show(k, now)}`)
      .join(' · ')}. 같은 조건으로 다시 하거나 --against 없이 새로 검사한다.`,
  )
}

const cut = (s: string, max: number) => {
  const all = [...flat(s)]
  return all.length > max ? `${all.slice(0, max).join('')}…` : all.join('')
}
/** 선택자는 끝이 그 요소를 가리킨다. */
const tail = (s: string) => {
  const all = [...flat(s)]
  return all.length > 200 ? `…${all.slice(-200).join('')}` : all.join('')
}
const sizesText = (s: string[]) => s.join(', ').replaceAll('x', '×')

function groupText(g: DesignGroup, mark = ''): string {
  const words = cut(g.text, 40)
  const more = g.count > 1 ? `  외 ${g.count - 1}곳` : ''
  return (
    `${mark}${LEVEL[g.level]} ${g.rule}  ${cut(g.value, 100)}  ${flat(g.message)}\n` +
    `  ${tail(g.selectors[0]!)}${words ? `  "${words}"` : ''}${more}  [${sizesText(g.sizes)}]\n`
  )
}

function groupsText(all: string[]): string {
  const rest = all.length - GROUPS_MAX
  return all.slice(0, GROUPS_MAX).join('') + (rest > 0 ? `… 묶음 ${rest}개가 더 있다. 결과 파일에 모두 있다.\n` : '')
}

const unknownCount = ({ focus, ...n }: DesignReport['unknown']) =>
  Object.values(n).reduce((a, b) => a + b, 0) + (focus ? 1 : 0)

function unknownText({ unknown: u, ignored }: DesignReport): string {
  const parts = [
    u.contrast && `바탕을 알 수 없는 글자 ${u.contrast}곳`,
    u.token && `읽지 못한 색 ${u.token}곳`,
    u.frames && `다른 출처의 틀 ${u.frames}개`,
    u.canvas && `canvas ${u.canvas}개`,
    u.nodes && `너무 많아 재지 않은 요소 ${u.nodes}개`,
    u.focus && '포커스를 끝까지 보지 못함',
  ].filter(Boolean)
  return (parts.length ? `판정 못 함: ${parts.join(' · ')}\n` : '') + (ignored ? `표시로 숨긴 것: ${ignored}곳\n` : '')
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

/** 주소를 옮겨 갔으면 알린다. 로그인 화면을 재고 통과로 읽는 일을 막는다. */
function movedText({ shots, asked }: Done): string {
  if (asked === undefined) return ''
  const landed = [...new Set(shots.map((s) => s.url))].filter((u) => !sameAddress(asked, u))
  return landed.map((u) => `! 다른 주소가 열렸다: ${cut(u, 200)}\n`).join('')
}
function sameAddress(asked: string, landed: string): boolean {
  const at = URL.parse(asked)?.host ? URL.parse(asked) : URL.parse(`http://${asked}`)
  const to = URL.parse(landed)
  // 주소에 http를 붙이지 않았으면 https로 열릴 수 있다.
  return !!at && !!to && at.host === to.host && at.pathname === to.pathname && at.search === to.search
}

function human(d: Done): string {
  const { report: r, against } = d
  const count = (l: DesignGroup['level']) => r.groups.filter((g) => g.level === l).length
  const head =
    `오류 ${count('error')} · 경고 ${count('warn')} · 참고 ${count('note')} · 판정 못 함 ${unknownCount(r.unknown)}\n` +
    `조건: ${sizesText(r.conditions.sizes)} · 색 기준: ${d.basis}\n${movedText(d)}`
  const body = against
    ? [
        ...against.added.map((g) => groupText(g, '새로 ')),
        ...against.left.map((g) => groupText(g, g.was === g.count ? '남음 ' : `남음(${g.was}→${g.count}곳) `)),
      ]
    : r.groups.map((g) => groupText(g))
  return (
    (against
      ? `해결 ${against.fixed.length} · 남음 ${against.left.length} · 새로 생김 ${against.added.length}\n`
      : '') +
    head +
    (body.length ? `\n${groupsText(body)}` : '') +
    `\n${unknownText(r)}결과: ${join(d.dir, 'check.json')}\n`
  )
}

function folder(out: string | undefined, io: Io): string {
  if (out === undefined) return mkdtempSync(join(tmpdir(), 'pitter-design-'))
  const dir = resolve(io.cwd, out)
  try {
    mkdirSync(dir, { recursive: true })
  } catch (e) {
    throw new CliError(`결과 폴더를 만들 수 없다(${(e as NodeJS.ErrnoException).code}): ${dir}`)
  }
  return dir
}

function save(dir: string, r: CliDesignChecked): void {
  try {
    for (const s of r.shots) {
      const size = /^\d+x\d+$/.exec(s.size)?.[0]
      if (!size) throw new CliError('Pitter 서버가 모르는 크기를 보냈다.')
      writeFileSync(join(dir, `${size}.png`), Buffer.from(s.png, 'base64'))
    }
    writeFileSync(join(dir, 'check.json'), `${JSON.stringify(r.report, null, 2)}\n`)
  } catch (e) {
    if (e instanceof CliError) throw e
    throw new CliError(`결과를 쓸 수 없다(${(e as NodeJS.ErrnoException).code}): ${dir}`)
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
    throw new UsageError('검사할 주소나 --space 가운데 하나를 준다.')
  if (url !== undefined && values.page !== undefined) throw new UsageError('--page는 --space와 함께 쓴다.')
  if (url !== undefined) return { values, url: filled('주소', url)!, at: { url } }
  const page = required('page', values.page)
  if (!/^p[1-9]\d*$/.test(page)) throw new UsageError(`페이지 이름이 아니다: ${page}. p1처럼 적는다.`)
  return { values, url: undefined, at: { space: required('space', values.space), page } }
}

async function measure({ values, url, at }: Read, io: Io): Promise<Done> {
  const sizes = sizesOf(values.size ?? SIZES)
  const chosen = rulesOf(values.rule)
  const before = values.against === undefined ? undefined : previous(resolve(io.cwd, values.against))
  const { rules, palette, file } = basis(chosen, values.design, values.rule !== undefined, io)
  const now = { ...(url === undefined ? {} : { url }), sizes: sizes.map(sizeName), rules, palette }
  // 견줄 수 없으면 재기 전에 알린다.
  if (before) same(before.conditions, now)
  const dir = folder(values.out, io)
  const wait = values['wait-for']
  const body: CliDesignCheck = { ...at, sizes, rules, palette, ...(wait === undefined ? {} : { waitFor: wait }) }
  const r = await call(io, 'POST', '/design/check', CliDesignChecked, body, CHECK_MS)
  // 이미 연 페이지의 주소는 재고 나서야 안다. 앞의 결과를 덮어쓰기 전에 본다.
  if (before) same(before.conditions, r.report.conditions)
  save(dir, r)
  const against = before && (compare(before, r.report) as Compared)
  const using = file ?? (chosen.includes('token') ? '없음(DESIGN.md가 없다)' : '보지 않음')
  return { ...r, against, asked: url, basis: using, dir }
}

/** 화면을 검사한다. 0 오류 없음, 1 오류가 있거나 검사하지 못함, 2 잘못된 사용법이나 견줄 수 없음, 3 사용자가 조작 중. */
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
    // 안내문은 코드로 할 일을 찾는다.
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
  if (command !== 'check') throw new UsageError(`모르는 디자인 명령: ${command ?? '(없음)'}`)
  return check(argv, io)
}
