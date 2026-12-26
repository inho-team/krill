import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { RemoteFiles } from '@pitter/connections/files'
import type {
  Transfer,
  TransferAction,
  TransferCanceled,
  TransferCheck,
  TransferCreate,
  TransferPlan,
} from '@pitter/protocol'
import type { SavedTransfer, SavedTransferPlan } from '../storage/records.js'
import type { Store } from '../storage/store.js'
import { fileError, refuse } from './file-errors.js'
import type { Lease, RemoteSessions } from './remote-sessions.js'
import { download, dropLocalPart, remotePart, upload } from './transfer-copy.js'
import { planTransfer, type Planned, type PlannedFile } from './transfer-plan.js'
import { localSide, remoteSide } from './transfer-sides.js'

/** Number of transfers running together per connection. */
const TOGETHER = 2
/** Only this many finished transfers are kept in the list. */
const KEEP_DONE = 50
/** Intervals for announcing progress and for writing it to disk. */
const TELL_MS = 400
const SAVE_MS = 2000
/** Files no larger than this are moved several at a time. Each file takes about eight round trips to the server, so one at a time is slow with a distant server. */
const SMALL = 256 * 1024
const SMALL_TOGETHER = 8

const COPY = { up: upload, down: download }
/** Mark for the temporary file. Fixed by the transfer and the order. */
const partOf = (saved: SavedTransfer, at: number) => `${saved.id}-${at}`

/** Number of consecutive small files from at. 1 means move just one. */
function batchAt(files: PlannedFile[], at: number): number {
  const next = files.slice(at, at + SMALL_TOGETHER)
  const big = next.findIndex((f) => f.size > SMALL)
  return Math.max(1, big < 0 ? next.length : big)
}

type Live = {
  saved: SavedTransfer
  /** Bytes moved of the current file. */
  now: number
  savedAt: number
  /** When pausing, waits until the running work ends. */
  run?: { stop: AbortController; over: Promise<void> }
}

/**
 * Transfer queue. The server does the moving, so it continues when the screen closes. Quitting Pitter pauses it, and a person resumes it after a restart.
 * 'changed' is when the list or progress changes.
 */
export class Transfers extends EventEmitter<{ changed: [] }> {
  private readonly live = new Map<string, Live>()
  private readonly plans = new Map<string, SavedTransferPlan>()
  private telling: NodeJS.Timeout | undefined
  private closing = false

  constructor(
    private readonly store: Pick<Store, 'transfers' | 'transferPlans'>,
    private readonly sessions: RemoteSessions,
    private readonly now: () => number = Date.now,
  ) {
    super()
    for (const p of store.transferPlans.list()) this.plans.set(p.id, p)
    for (const saved of store.transfers.list()) {
      if (saved.state === 'waiting' || saved.state === 'running') saved.state = 'paused'
      this.live.set(saved.id, { saved, now: 0, savedAt: 0 })
    }
    sessions.busy = (id) => this.busy(id)
  }

  list(): Transfer[] {
    return [...this.live.values()].map((x) => this.view(x))
  }

  async check(q: TransferCheck): Promise<TransferPlan> {
    return (await this.plan(q)).count
  }

  /** Starts. With undecided conflicts, refuses with exists. */
  async create(q: TransferCreate): Promise<Transfer> {
    const { plan, count, undecided } = await this.plan(q)
    if (undecided > 0) throw refuse('exists', 'The same name exists. Decide what to do first')
    const id = randomUUID()
    const first = q.from[0]!
    const saved: SavedTransfer = {
      id,
      connectionId: q.connectionId,
      direction: q.direction,
      name: first.split(q.direction === 'up' ? /[\\/]/ : '/').findLast((x) => x !== '') ?? first,
      items: q.from.length,
      to: q.to,
      state: 'waiting',
      skipped: count.skipped,
      total: plan.files.length,
      bytes: plan.files.reduce((n, f) => n + f.size, 0),
      next: 0,
      done: 0,
      createdAt: this.now(),
    }
    const live: Live = { saved, now: 0, savedAt: 0 }
    this.plans.set(id, { id, ...plan })
    this.live.set(id, live)
    this.store.transferPlans.save(id, this.plans.get(id)!, saved.createdAt)
    this.save(live)
    this.pump(q.connectionId)
    return this.view(live)
  }

  async act(id: string, { action }: TransferAction): Promise<Transfer> {
    const live = this.get(id)
    const { saved } = live
    if (action === 'pause') {
      if (saved.state === 'waiting' || saved.state === 'running') this.set(live, 'paused')
      await this.stop(live)
    } else if (saved.state === 'paused' || saved.state === 'failed') {
      // If no connection is open, the screen opens one first.
      if (!this.sessions.find(saved.connectionId)) throw refuse('closed', 'The connection for files is not open')
      await this.stop(live)
      if (action === 'restart') this.fromStart(saved)
      delete saved.failure
      this.set(live, 'waiting')
    }
    this.pump(saved.connectionId)
    return this.view(live)
  }

  /** If running, stops it and deletes the temporary file. If finished, only takes it off the list. Files already moved are left alone. */
  async cancel(id: string): Promise<TransferCanceled> {
    const live = this.get(id)
    if (live.saved.state !== 'done') this.set(live, 'paused')
    await this.stop(live)
    const leftover = await this.dropPart(live)
    this.forget(id)
    this.tell()
    this.pump(live.saved.connectionId)
    return { ok: true, ...(leftover === undefined ? {} : { leftover }) }
  }

  /** The connection was deleted. Deletes its transfers too. */
  async removed(connectionId: string): Promise<void> {
    for (const x of this.live.values()) if (x.saved.connectionId === connectionId) await this.cancel(x.saved.id)
  }

  /** Pauses what is running and records how far it got. */
  async close(): Promise<void> {
    this.closing = true
    clearTimeout(this.telling)
    await Promise.all([...this.live.values()].map((x) => this.stop(x)))
  }

  private busy(connectionId: string): boolean {
    return [...this.live.values()].some(
      ({ saved }) => saved.connectionId === connectionId && (saved.state === 'waiting' || saved.state === 'running'),
    )
  }

  private async plan(q: TransferCreate): Promise<Planned> {
    const files = this.sessions.find(q.connectionId)?.files
    if (!files) throw refuse('closed', 'The connection for files is not open')
    const remote = remoteSide(files)
    const [src, dst] = q.direction === 'up' ? [localSide, remote] : [remote, localSide]
    return planTransfer({ side: src, paths: q.from }, { side: dst, dir: q.to }, q)
  }

  private pump(connectionId: string): void {
    if (this.closing) return
    const mine = [...this.live.values()].filter((x) => x.saved.connectionId === connectionId)
    let room = TOGETHER - mine.filter((x) => x.run).length
    for (const live of mine) {
      if (room <= 0) return
      if (live.saved.state !== 'waiting' || live.run) continue
      room--
      const stop = new AbortController()
      this.set(live, 'running')
      live.run = { stop, over: this.run(live, stop.signal) }
    }
  }

  private async run(live: Live, signal: AbortSignal): Promise<void> {
    const { saved } = live
    let lease: Lease | undefined
    try {
      lease = await this.sessions.lease(saved.connectionId)
      if (!lease) throw refuse('closed', 'The connection for files is not open')
      await this.copyAll(live, lease.files, signal)
      this.set(live, 'done')
      this.dropPlan(saved.id)
      this.trim()
    } catch (e) {
      // If the user paused it, the state has already changed.
      if (!signal.aborted) {
        saved.failure = fileError(e).code
        this.set(live, 'failed')
      } else if (saved.state === 'running') this.set(live, 'paused')
    } finally {
      lease?.release()
      delete live.run
      this.pump(saved.connectionId)
    }
  }

  private async copyAll(live: Live, files: RemoteFiles, signal: AbortSignal): Promise<void> {
    const { saved } = live
    const plan = this.plans.get(saved.id)!
    const side = saved.direction === 'up' ? remoteSide(files) : localSide
    if (saved.next === 0)
      for (const dir of plan.folders) {
        signal.throwIfAborted()
        if (!(await side.stat(dir))) await side.mkdir(dir)
      }
    while (saved.next < plan.files.length) {
      signal.throwIfAborted()
      const batch = saved.part ? 1 : batchAt(plan.files, saved.next)
      if (batch > 1) await this.copySmall(live, files, plan.files, batch, signal)
      else await this.copyOne(live, files, plan.files[saved.next]!, signal)
      live.now = 0
      if (this.now() - live.savedAt > SAVE_MS) this.save(live)
      this.tell()
    }
  }

  private async copyOne(live: Live, files: RemoteFiles, file: PlannedFile, signal: AbortSignal): Promise<void> {
    const { saved } = live
    let size = file.size
    await COPY[saved.direction]({
      files,
      file,
      part: partOf(saved, saved.next),
      resume: saved.part,
      signal,
      started: (source) => {
        // If the size changed after planning, adjust the total size too.
        saved.bytes += source.size - (saved.part?.size ?? size)
        size = source.size
        saved.part = source
        this.save(live)
      },
      progress: (bytes) => {
        live.now = bytes
        this.tell()
      },
    })
    saved.next++
    saved.done += size
    delete saved.part
  }

  /**
   * Moves several small files together. If one fails, the rest are still finished, and the finished ones are recorded so they are skipped on resume.
   * Small files are not resumed; they are moved again from the start.
   */
  private async copySmall(
    live: Live,
    files: RemoteFiles,
    plan: PlannedFile[],
    batch: number,
    signal: AbortSignal,
  ): Promise<void> {
    const { saved } = live
    saved.batch = batch
    const ahead = (saved.ahead ??= [])
    this.save(live)
    const moved = new Map<number, number>()
    const one = async (at: number): Promise<void> => {
      const file = plan[at]!
      let size = file.size
      await COPY[saved.direction]({
        files,
        file,
        part: partOf(saved, at),
        resume: undefined,
        signal,
        started: (source) => void (size = source.size),
        progress: (bytes) => {
          moved.set(at, bytes)
          live.now = [...moved.values()].reduce((a, b) => a + b, 0)
          this.tell()
        },
      })
      moved.delete(at)
      saved.bytes += size - file.size
      saved.done += size
      ahead.push(at)
    }
    const left = Array.from({ length: batch }, (_, i) => saved.next + i).filter((at) => !ahead.includes(at))
    const results = await Promise.allSettled(left.map(one))
    const bad = results.find((r) => r.status === 'rejected')
    if (bad) {
      live.now = 0
      throw bad.reason
    }
    saved.next += batch
    delete saved.batch
    delete saved.ahead
  }

  private async stop(live: Live): Promise<void> {
    const { run } = live
    if (!run) return
    run.stop.abort()
    await run.over
  }

  /** Moves a partly moved file from the start. Other files are left alone. */
  private fromStart(saved: SavedTransfer): void {
    const file = this.plans.get(saved.id)?.files[saved.next]
    if (file && saved.part) saved.bytes += file.size - saved.part.size
    delete saved.part
  }

  /** Deletes partly moved temporary files. For a server file that could not be deleted, returns its place. */
  private async dropPart({ saved }: Live): Promise<string | undefined> {
    const count = saved.part ? 1 : (saved.batch ?? 0)
    let leftover: string | undefined
    for (let at = saved.next; at < saved.next + count; at++) {
      const file = this.plans.get(saved.id)?.files[at]
      if (file && !saved.ahead?.includes(at)) leftover ??= await this.dropOne(saved, file, partOf(saved, at))
    }
    return leftover
  }

  private async dropOne(saved: SavedTransfer, file: PlannedFile, part: string): Promise<string | undefined> {
    if (saved.direction === 'down') {
      await dropLocalPart(file.to, part).catch(() => {})
      return undefined
    }
    const temp = remotePart(file.to, part)
    const files = this.sessions.find(saved.connectionId)?.files
    try {
      if (!files) return temp
      if (await files.lstat(temp)) await files.unlink(temp)
      return undefined
    } catch {
      return temp
    }
  }

  private get(id: string): Live {
    const live = this.live.get(id)
    if (!live) throw refuse('not_found', 'The transfer does not exist')
    return live
  }

  private view({ saved, now }: Live): Transfer {
    const file = saved.state === 'done' ? undefined : this.plans.get(saved.id)?.files[saved.next]
    return {
      id: saved.id,
      connectionId: saved.connectionId,
      direction: saved.direction,
      name: saved.name,
      items: saved.items,
      to: saved.to,
      state: saved.state,
      files: { done: saved.next + (saved.ahead?.length ?? 0), total: saved.total },
      bytes: { done: Math.min(saved.done + now, saved.bytes), total: saved.bytes },
      skipped: saved.skipped,
      ...(file ? { current: file.at } : {}),
      ...(saved.failure ? { failure: saved.failure } : {}),
      createdAt: saved.createdAt,
    }
  }

  private set(live: Live, state: SavedTransfer['state']): void {
    live.saved.state = state
    this.save(live)
    this.tell()
  }

  private save(live: Live): void {
    if (!this.live.has(live.saved.id)) return
    live.savedAt = this.now()
    this.store.transfers.save(live.saved.id, live.saved, live.saved.createdAt)
  }

  private dropPlan(id: string): void {
    this.plans.delete(id)
    this.store.transferPlans.delete(id)
  }

  private forget(id: string): void {
    this.live.delete(id)
    this.store.transfers.delete(id)
    this.dropPlan(id)
  }

  private trim(): void {
    const done = [...this.live.values()].filter((x) => x.saved.state === 'done')
    for (const x of done.slice(0, Math.max(0, done.length - KEEP_DONE))) this.forget(x.saved.id)
  }

  /** Progress is frequent, so gather it before announcing. */
  private tell(): void {
    if (this.telling || this.closing) return
    this.telling = setTimeout(() => {
      this.telling = undefined
      this.emit('changed')
    }, TELL_MS)
    this.telling.unref()
  }
}
