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
/** Checks, previews and draft audio run the engine and then answer. */
const QUICK_MS = 150_000
/** The first Cycles frame includes Metal compilation. Receives the response after the server's 10-minute limit. */
const FRAME_MS = 11 * 60_000
const WAIT_DEFAULT_S = 600
const WAIT_MAX_S = 3600

const STATUS: Record<VideoJobStatus, string> = {
  queued: 'waiting',
  running: 'working',
  done: 'done',
  failed: 'failed',
  canceled: 'canceled',
}

/** The server accepts only absolute paths. Resolved from the folder where the command was called. */
const at = (io: Io, path: string) => resolve(io.cwd, path)
const optional = (io: Io, name: string, value: string | undefined) =>
  value === undefined ? {} : { [name]: at(io, required(name, value)) }

function jobPath(id: string, rest = ''): string {
  if (!/^[\w-]{1,64}$/.test(id)) throw new UsageError(`Not a job ID: ${id}`)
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
      ['Job', j.id],
      ['Kind', j.kind === 'render' ? (j.final ? 'render (final)' : 'render (review)') : 'split recording'],
      ['State', stateOf(j)],
      ['Episode', j.episode],
      ...(j.out ? ([['Output', j.out]] as [string, string][]) : []),
    ]) +
    (j.outputs ?? []).map((o) => `  ${flat(o.name)}  ${size(o.bytes)}\n`).join('') +
    (j.warning ? `! ${flat(j.warning)}\n` : '') +
    (j.error
      ? j.error.message
          .split(/\r?\n/)
          .filter((l) => l.trim())
          .map((l) => `! ${flat(l)}\n`)
          .join('') || `! The engine ended with exit code ${j.error.code ?? '(none)'}.\n`
      : '')
  )
}

async function status(argv: string[], io: Io): Promise<0 | 1> {
  const { values } = args(argv, { json }, 0)
  const r = await call(io, 'GET', '/video/status', VideoStatus)
  const mark = (ok: boolean) => (ok ? 'yes' : 'no')
  print(
    io,
    values.json,
    r,
    () =>
      fields([
        ['Engine', mark(r.engine)],
        ['ffmpeg', mark(r.ffmpeg)],
        ['whisper', mark(r.whisper)],
        ['uv', mark(r.uv)],
        ['sculta', mark(r.sculta)],
      ]) +
      (r.engine ? '' : '! This Pitter app has no video engine.\n') +
      (r.ffmpeg ? '' : '! ffmpeg is missing, so videos cannot be made. Install it with brew install ffmpeg.\n') +
      (r.whisper && r.uv
        ? ''
        : '! whisper or uv is missing, so recordings cannot be split (video split). Rendering works.\n') +
      (r.sculta
        ? ''
        : '! sculta or node is missing, so 3D models cannot be made (video model). Existing GLB files still render.\n'),
  )
  return r.engine && r.ffmpeg ? 0 : 1
}

async function schema(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { json }, argv.filter((a) => !a.startsWith('-')).length ? 1 : 0)
  const r = await call(io, 'GET', `/video/schema${query({ kind: positionals[0] })}`, Schema, undefined, QUICK_MS)
  io.out(`${JSON.stringify(r.schema, null, values.json ? undefined : 2)}\n`)
  return 0
}

/** 0 only when there are no problems. */
async function check(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { audio: text, deep: flag, json }, 1)
  const body = {
    episode: at(io, positionals[0]!),
    ...optional(io, 'audio', values.audio),
    ...(values.deep ? { deep: true } : {}),
  }
  const r = await call(io, 'POST', '/video/check', VideoCheck, body, QUICK_MS)
  const issue = (mark: string) => (i: (typeof r.errors)[number]) =>
    `${mark} ${[i.scene === undefined ? '' : `scene ${i.scene + 1}`, i.line ?? ''].filter(Boolean).join(' ')}${
      i.scene === undefined && !i.line ? '' : ': '
    }${flat(i.message)} (${i.code})\n`
  print(
    io,
    values.json,
    r,
    () =>
      (r.ok ? 'Check passed' : `Problems: ${r.errors.length}`) +
      `. Sentences: ${r.lines ?? '-'}, scenes: ${r.scenes ?? '-'}` +
      (r.totalSecs === undefined ? '' : `, ${r.totalSecs.toFixed(1)} seconds`) +
      '\n' +
      (r.audio === 'none'
        ? '! There is no sentence audio, so the timing check was skipped. Make draft audio with pitter video draft.\n'
        : '') +
      (r.audio === 'partial' ? '! Only some of the sentence audio exists.\n' : '') +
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
      `Created: ${r.out}\n` +
      fields([
        ['Time', `${r.time.toFixed(2)} s / ${r.totalSecs.toFixed(1)} s (frame ${r.frame})`],
        ['Scene', `${r.scene + 1}${r.kind ? ` (${r.kind})` : ''}`],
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
      `Draft audio for ${r.lines} sentences (${r.totalSecs.toFixed(1)} seconds): ${r.audio}\n` +
      'It is a silent placeholder. Pass it with --audio only to look at scenes, and stop using it once the real narration exists.\n',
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
      `Created: ${r.out}\n` +
      `Parts: ${r.parts.length}, triangles: ${r.parts.reduce((n, p) => n + p.tris, 0)}\n` +
      r.parts
        .map((p) => `  ${row([flat(p.name), `${p.size.map(mm).join(' x ')} mm`, `${p.tris} triangles`])}`)
        .join('') +
      r.notes
        .map((n) => {
          const more = n.parts.length > 3 ? ` and ${n.parts.length - 3} more` : ''
          return `! ${n.code}: ${flat(n.message)}${n.parts.length ? ` (${flat(n.parts.slice(0, 3).join(', '))}${more})` : ''}\n`
        })
        .join(''),
  )
  return 0
}

/** Asks the server in slices until it ends. 0 only when it finished. */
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
      : `Timed out: ${stateOf(r.job)}. Do not start it again. Wait again with pitter video wait ${r.job.id}.\n`,
  )
  return r.job.status === 'done' ? 0 : 1
}

async function begin(io: Io, input: VideoJobCreate, v: { wait?: boolean; timeout?: string; json?: boolean }) {
  if (v.timeout !== undefined && !v.wait) throw new UsageError('Use --timeout together with --wait.')
  // Reports usage errors before creating the job.
  integer('timeout', v.timeout, WAIT_DEFAULT_S, WAIT_MAX_S)
  const me = io.env.ORCA_AGENT_SESSION_ID
  const r = await call(io, 'POST', '/video/jobs', One, { ...input, ...(me ? { me } : {}) }, READ_MS)
  if (v.wait) return until(io, r.job.id, v.timeout, v.json)
  print(
    io,
    v.json,
    r,
    () =>
      `Started: ${r.job.id} (${stateOf(r.job)})\n` +
      `Wait until it ends with pitter video wait ${r.job.id}. Do not start the same episode again.\n`,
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
    () => r.jobs.map((j) => row([j.id, stateOf(j), j.kind, j.out ?? j.episode])).join('') || 'No video jobs.\n',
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
      : `Canceling: ${r.job.id}\nCheck that it stopped with pitter video show ${r.job.id}.\n`,
  )
  return 0
}

const COMMANDS = new Map(
  Object.entries({ status, schema, check, frame, draft, model, render, split, jobs, show, wait, cancel }),
)

/** Video engine commands. Makes videos from files on the computer that has the Pitter app. */
export async function video(command: string | undefined, argv: string[], io: Io): Promise<0 | 1> {
  const run = COMMANDS.get(command ?? '')
  if (!run) throw new UsageError(`Unknown video command: ${command ?? '(none)'}`)
  return run(argv, io)
}
