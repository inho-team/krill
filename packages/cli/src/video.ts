import { resolve } from 'node:path'
import {
  isVideoJobOver,
  VIDEO_WAIT_MAX_SEC,
  VideoCheck,
  VideoDraft,
  VideoFrame,
  VideoJob,
  VideoModel,
  VideoStatus,
  type VideoJobCreate,
  type VideoJobStatus,
} from '@pitter/protocol'
import * as z from 'zod'
import { args, flat, integer, json, required, text, UsageError } from './args.js'
import { call } from './client.js'
import { fields, print, query, row } from './lookup.js'
import { READ_MS, WAIT_MARGIN_MS } from './messages.js'
import { reporting } from './program-status.js'
import type { Io } from './run.js'

const One = z.object({ job: VideoJob })
const Many = z.object({ jobs: z.array(VideoJob) })
const Schema = z.object({ schema: z.unknown() })

const flag = { type: 'boolean' } as const
/** 검사·미리보기·임시 음성은 엔진을 돌리고 답한다. */
const QUICK_MS = 150_000
/** 첫 Cycles 프레임은 Metal 컴파일을 포함한다. 서버의 10분 제한 뒤에 응답을 받는다. */
const FRAME_MS = 11 * 60_000
const WAIT_DEFAULT_S = 600
const WAIT_MAX_S = 3600

const STATUS: Record<VideoJobStatus, string> = {
  queued: '기다리는 중',
  running: '만드는 중',
  done: '끝남',
  failed: '실패',
  canceled: '취소함',
}

/** 서버는 절대 경로만 받는다. 명령을 부른 폴더를 기준으로 푼다. */
const at = (io: Io, path: string) => resolve(io.cwd, path)
const optional = (io: Io, name: string, value: string | undefined) =>
  value === undefined ? {} : { [name]: at(io, required(name, value)) }

function jobPath(id: string, rest = ''): string {
  if (!/^[\w-]{1,64}$/.test(id)) throw new UsageError(`작업 ID가 아니다: ${id}`)
  return `/video/jobs/${id}${rest}`
}

const percent = (j: VideoJob) =>
  j.progress && j.progress.total > 0 ? ` ${Math.floor((j.progress.frame / j.progress.total) * 100)}%` : ''

const stateOf = (j: VideoJob) => STATUS[j.status] + (j.status === 'running' ? percent(j) : '')

const size = (bytes: number) =>
  bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`

function detail(j: VideoJob): string {
  return (
    fields([
      ['작업', j.id],
      ['종류', j.kind === 'render' ? (j.final ? '렌더(게시본)' : '렌더(검토본)') : '녹음 나누기'],
      ['상태', stateOf(j)],
      ['회차', j.episode],
      ...(j.out ? ([['출력', j.out]] as [string, string][]) : []),
    ]) +
    (j.outputs ?? []).map((o) => `  ${flat(o.name)}  ${size(o.bytes)}\n`).join('') +
    (j.warning ? `! ${flat(j.warning)}\n` : '') +
    (j.error
      ? j.error.message
          .split(/\r?\n/)
          .filter((l) => l.trim())
          .map((l) => `! ${flat(l)}\n`)
          .join('') || `! 엔진이 종료 코드 ${j.error.code ?? '없음'}로 끝났다.\n`
      : '')
  )
}

async function status(argv: string[], io: Io): Promise<0 | 1> {
  const { values } = args(argv, { json }, 0)
  const r = await call(io, 'GET', '/video/status', VideoStatus)
  const mark = (ok: boolean) => (ok ? '있음' : '없음')
  print(
    io,
    values.json,
    r,
    () =>
      fields([
        ['엔진', mark(r.engine)],
        ['ffmpeg', mark(r.ffmpeg)],
        ['whisper', mark(r.whisper)],
        ['uv', mark(r.uv)],
        ['sculta', mark(r.sculta)],
      ]) +
      (r.engine ? '' : '! 이 Pitter 앱에는 영상 엔진이 없다.\n') +
      (r.ffmpeg ? '' : '! ffmpeg가 없어 영상을 만들 수 없다. brew install ffmpeg 로 설치한다.\n') +
      (r.whisper && r.uv ? '' : '! whisper나 uv가 없어 녹음을 나눌 수 없다(video split). 렌더는 된다.\n') +
      (r.sculta ? '' : '! sculta나 node가 없어 3D 모델을 만들 수 없다(video model). 이미 있는 GLB는 렌더된다.\n'),
  )
  return r.engine && r.ffmpeg ? 0 : 1
}

async function schema(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { json }, argv.filter((a) => !a.startsWith('-')).length ? 1 : 0)
  const r = await call(io, 'GET', `/video/schema${query({ kind: positionals[0] })}`, Schema, undefined, QUICK_MS)
  io.out(`${JSON.stringify(r.schema, null, values.json ? undefined : 2)}\n`)
  return 0
}

/** 문제가 없을 때만 0. */
async function check(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { audio: text, deep: flag, json }, 1)
  const body = {
    episode: at(io, positionals[0]!),
    ...optional(io, 'audio', values.audio),
    ...(values.deep ? { deep: true } : {}),
  }
  const r = await call(io, 'POST', '/video/check', VideoCheck, body, QUICK_MS)
  const issue = (mark: string) => (i: (typeof r.errors)[number]) =>
    `${mark} ${[i.scene === undefined ? '' : `장면 ${i.scene + 1}`, i.line ?? ''].filter(Boolean).join(' ')}${
      i.scene === undefined && !i.line ? '' : ': '
    }${flat(i.message)} (${i.code})\n`
  print(
    io,
    values.json,
    r,
    () =>
      (r.ok ? '검사 통과' : `문제 ${r.errors.length}개`) +
      `: 문장 ${r.lines ?? '-'}개, 장면 ${r.scenes ?? '-'}개` +
      (r.totalSecs === undefined ? '' : `, ${r.totalSecs.toFixed(1)}초`) +
      '\n' +
      (r.audio === 'none'
        ? '! 문장 음성이 없어 시각 검사를 건너뛰었다. pitter video draft 로 임시 음성을 만든다.\n'
        : '') +
      (r.audio === 'partial' ? '! 문장 음성이 일부만 있다.\n' : '') +
      r.errors.map(issue('x')).join('') +
      r.warnings.map(issue('!')).join(''),
  )
  return r.ok ? 0 : 1
}

async function frame(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { at: text, out: text, audio: text, final: flag, json }, 1)
  const body = {
    episode: at(io, positionals[0]!),
    at: required('at', values.at),
    out: at(io, required('out', values.out)),
    ...optional(io, 'audio', values.audio),
    ...(values.final ? { final: true } : {}),
  }
  const r = await call(io, 'POST', '/video/frame', VideoFrame, body, FRAME_MS)
  print(
    io,
    values.json,
    r,
    () =>
      `만듦: ${r.out}\n` +
      fields([
        ['시각', `${r.time.toFixed(2)}초 / ${r.totalSecs.toFixed(1)}초 (프레임 ${r.frame})`],
        ['장면', `${r.scene + 1}${r.kind ? ` (${r.kind})` : ''}`],
      ]),
  )
  return 0
}

async function draft(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { json }, 1)
  const r = await call(io, 'POST', '/video/draft', VideoDraft, { episode: at(io, positionals[0]!) }, QUICK_MS)
  print(
    io,
    values.json,
    r,
    () =>
      `임시 음성 ${r.lines}개(${r.totalSecs.toFixed(1)}초): ${r.audio}\n` +
      '소리가 없는 자리 표시다. 장면을 볼 때만 --audio 로 주고, 실제 내레이션이 생기면 쓰지 않는다.\n',
  )
  return 0
}

async function model(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { out: text, json }, 1)
  const body = { model: at(io, positionals[0]!), ...optional(io, 'out', values.out) }
  const r = await call(io, 'POST', '/video/model', VideoModel, body, QUICK_MS)
  const mm = (n: number) => String(Number(n.toFixed(2)))
  print(
    io,
    values.json,
    r,
    () =>
      `만듦: ${r.out}\n` +
      `부품 ${r.parts.length}개, 삼각형 ${r.parts.reduce((n, p) => n + p.tris, 0)}개\n` +
      r.parts
        .map((p) => `  ${row([flat(p.name), `${p.size.map(mm).join(' x ')} mm`, `삼각형 ${p.tris}개`])}`)
        .join('') +
      r.notes
        .map((n) => {
          const more = n.parts.length > 3 ? ` 외 ${n.parts.length - 3}건` : ''
          return `! ${n.code}: ${flat(n.message)}${n.parts.length ? ` (${flat(n.parts.slice(0, 3).join(', '))}${more})` : ''}\n`
        })
        .join(''),
  )
  return 0
}

/** 끝날 때까지 서버에 나눠 묻는다. 끝났을 때만 0. */
async function until(io: Io, id: string, timeout: string | undefined, asJson: boolean | undefined): Promise<0 | 1> {
  const path = jobPath(id, '/wait')
  let left = integer('timeout', timeout, WAIT_DEFAULT_S, WAIT_MAX_S) * 1000
  const deadline = io.now() + left
  const poll = async () => {
    for (;;) {
      const seconds = Math.max(1, Math.min(Math.ceil(left / 1000), VIDEO_WAIT_MAX_SEC))
      const r = await call(io, 'POST', path, One, { seconds }, seconds * 1000 + WAIT_MARGIN_MS)
      left = deadline - io.now()
      if (isVideoJobOver(r.job.status) || left < 1000) return r
    }
  }
  const r = await reporting(io, asJson, poll, ({ job }) =>
    isVideoJobOver(job.status) ? { state: job.status === 'done' ? 'done' : 'error' } : { state: 'clear' },
  )
  print(io, asJson, r, () =>
    isVideoJobOver(r.job.status)
      ? detail(r.job)
      : `시간 초과: ${stateOf(r.job)}. 다시 시작하지 말고 pitter video wait ${r.job.id} 로 다시 기다린다.\n`,
  )
  return r.job.status === 'done' ? 0 : 1
}

async function begin(io: Io, input: VideoJobCreate, v: { wait?: boolean; timeout?: string; json?: boolean }) {
  if (v.timeout !== undefined && !v.wait) throw new UsageError('--timeout은 --wait와 함께 쓴다.')
  // 사용법 오류는 작업을 만들기 전에 알린다.
  integer('timeout', v.timeout, WAIT_DEFAULT_S, WAIT_MAX_S)
  const me = io.env.ORCA_AGENT_SESSION_ID
  const r = await call(io, 'POST', '/video/jobs', One, { ...input, ...(me ? { me } : {}) }, READ_MS)
  if (v.wait) return until(io, r.job.id, v.timeout, v.json)
  print(
    io,
    v.json,
    r,
    () =>
      `시작함: ${r.job.id} (${stateOf(r.job)})\n` +
      `pitter video wait ${r.job.id} 로 끝날 때까지 기다린다. 같은 회차를 다시 시작하지 않는다.\n`,
  )
  return 0 as const
}

async function render(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(
    argv,
    { out: text, audio: text, final: flag, wait: flag, timeout: text, json },
    1,
  )
  return begin(
    io,
    {
      kind: 'render',
      episode: at(io, positionals[0]!),
      ...optional(io, 'audio', values.audio),
      ...optional(io, 'out', values.out),
      ...(values.final ? { final: true } : {}),
    },
    values,
  )
}

async function split(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { take: text, wait: flag, timeout: text, json }, 1)
  const take = at(io, required('take', values.take))
  return begin(io, { kind: 'split', episode: at(io, positionals[0]!), take }, values)
}

async function jobs(argv: string[], io: Io): Promise<0> {
  const { values } = args(argv, { json }, 0)
  const r = await call(io, 'GET', '/video/jobs', Many)
  print(
    io,
    values.json,
    r,
    () => r.jobs.map((j) => row([j.id, stateOf(j), j.kind, j.out ?? j.episode])).join('') || '영상 작업이 없다.\n',
  )
  return 0
}

async function show(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { json }, 1)
  const r = await call(io, 'GET', jobPath(positionals[0]!), One)
  print(io, values.json, r, () => detail(r.job))
  return 0
}

async function wait(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { timeout: text, json }, 1)
  jobPath(positionals[0]!)
  return until(io, positionals[0]!, values.timeout, values.json)
}

async function cancel(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { json }, 1)
  const r = await call(io, 'POST', jobPath(positionals[0]!, '/cancel'), One, {}, READ_MS)
  print(io, values.json, r, () =>
    isVideoJobOver(r.job.status)
      ? `${STATUS[r.job.status]}: ${r.job.id}\n`
      : `취소하는 중: ${r.job.id}\npitter video show ${r.job.id} 로 멈췄는지 확인한다.\n`,
  )
  return 0
}

const COMMANDS = new Map(
  Object.entries({ status, schema, check, frame, draft, model, render, split, jobs, show, wait, cancel }),
)

/** 영상 엔진 명령. Pitter 앱이 있는 컴퓨터의 파일로 영상을 만든다. */
export async function video(command: string | undefined, argv: string[], io: Io): Promise<0 | 1> {
  const run = COMMANDS.get(command ?? '')
  if (!run) throw new UsageError(`모르는 영상 명령: ${command ?? '(없음)'}`)
  return run(argv, io)
}
