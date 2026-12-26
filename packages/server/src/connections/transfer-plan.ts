import type { OnConflict, TransferPlan } from '@pitter/protocol'
import { refuse } from './file-errors.js'
import type { Node, Side } from './transfer-sides.js'

const MAX_FILES = 100_000
/** Only this many conflicting names are given to the screen. */
const NAMES = 200

export type PlannedFile = {
  from: string
  to: string
  /** Position inside the destination folder. Shown on the screen. */
  at: string
  size: number
  modifiedAt: number
  mode?: number
  /** Replaces an existing file. Without it, stops if the same name appears. */
  replaces?: true
}
export type Plan = { folders: string[]; files: PlannedFile[] }
/** undecided is the number of conflicts not decided yet. */
export type Planned = { plan: Plan; count: TransferPlan; undecided: number }
type Choice = { onConflict?: OnConflict | undefined; each?: Record<string, OnConflict> | undefined }

/**
 * Counts everything to move and finds conflicting names. Links inside the original are skipped and only counted.
 * Conflicts without a choice are left out of the plan and reported only in count.conflicts.
 */
export async function planTransfer(
  from: { side: Side; paths: string[] },
  into: { side: Side; dir: string },
  choice: Choice = {},
): Promise<Planned> {
  if (!into.side.valid(into.dir) || !from.paths.every((p) => from.side.valid(p)))
    throw refuse('not_found', 'An absolute path is required')
  if ((await into.side.stat(into.dir))?.kind !== 'dir')
    throw refuse('not_found', 'The destination folder does not exist')
  const job = new Planner(from.side, into.side, choice)
  const top: { path: string; node: Node }[] = []
  for (const path of from.paths) {
    const node = await from.side.stat(path)
    if (!node) throw refuse('not_found', 'The file or folder to move does not exist')
    top.push({ path, node })
  }
  await job.folder(top, into.dir, true, '')
  await job.rest()
  return { plan: job.plan, count: job.count, undecided: job.undecided }
}

class Planner {
  readonly plan: Plan = { folders: [], files: [] }
  readonly count: TransferPlan = {
    files: 0,
    folders: 0,
    bytes: 0,
    skipped: 0,
    conflicts: 0,
    names: [],
  }
  undecided = 0
  private readonly queue: (() => Promise<void>)[] = []

  constructor(
    private readonly src: Side,
    private readonly dst: Side,
    private readonly choice: Choice,
  ) {}

  async rest(): Promise<void> {
    for (let next = this.queue.pop(); next; next = this.queue.pop()) await next()
  }

  /** What goes into one folder. With exists, the folder is already there, so check for conflicts. */
  async folder(items: { path: string; node: Node }[], dir: string, exists: boolean, at: string): Promise<void> {
    const { src, dst } = this
    const there = new Map((exists ? await dst.list(dir) : []).map((x) => [dst.key(x.name), x]))
    for (const { path, node } of items) {
      if (node.kind !== 'file' && node.kind !== 'dir') {
        this.count.skipped++
        continue
      }
      const wanted = dst.fit(node.name)
      const found = there.get(dst.key(wanted))
      const place = await this.place({ dir, at, wanted, node, found, there })
      if (!place) continue
      // Record the names taken, so two originals that differ only in case do not land in the same place.
      there.set(dst.key(place.name), { ...node, name: place.name, taken: true } as Node)
      if (node.kind === 'file') {
        this.addFile(path, node, place)
        continue
      }
      this.count.folders++
      if (!place.exists) this.plan.folders.push(place.to)
      this.queue.push(async () => {
        const inside = await src.list(path)
        await this.folder(
          inside.map((x) => ({ path: src.join(path, x.name), node: x })),
          place.to,
          place.exists,
          place.at,
        )
      })
    }
  }

  private addFile(from: string, node: Node, place: Place): void {
    if (++this.count.files > MAX_FILES) throw refuse('too_large', `Up to ${MAX_FILES} files can be moved at a time`)
    this.count.bytes += node.size
    this.plan.files.push({
      from,
      to: place.to,
      at: place.at,
      size: node.size,
      modifiedAt: node.modifiedAt,
      ...(node.mode === undefined ? {} : { mode: node.mode }),
      ...(place.exists ? { replaces: true as const } : {}),
    })
  }

  /** Decides the destination. undefined if skipped or not decided yet. */
  private async place(q: {
    dir: string
    at: string
    wanted: string
    node: Node
    found: (Node & { taken?: true }) | undefined
    there: Map<string, Node>
  }): Promise<Place | undefined> {
    const { dir, wanted, node, found, there } = q
    const { dst } = this
    const at = (name: string) => (q.at === '' ? name : `${q.at}/${name}`)
    const fresh = (name: string): Place => ({ name, to: dst.join(dir, name), at: at(name), exists: false })
    if (!found) return fresh(wanted)
    if (found.taken) return fresh(this.unused(wanted, there))
    let to = dst.join(dir, found.name)
    let kind = found.kind
    if (kind === 'link') {
      // Do not replace the link itself with a file; write to where it points.
      kind = (await dst.stat(to))?.kind ?? 'other'
      if (kind === node.kind) to = await dst.realpath(to)
    }
    if (kind === 'dir' && node.kind === 'dir') return { name: found.name, to, at: at(found.name), exists: true }
    const where = at(wanted)
    const blocked = kind !== node.kind
    this.count.conflicts++
    if (this.count.names.length < NAMES) this.count.names.push({ path: where, blocked })
    const how = this.choice.each?.[where] ?? this.choice.onConflict
    if (how === 'rename') return fresh(this.unused(wanted, there))
    if (how === 'overwrite') {
      if (blocked) throw refuse('exists', 'A file and a folder have the same name, so it cannot be overwritten')
      return { name: found.name, to, at: where, exists: true }
    }
    if (!how) this.undecided++
    return undefined
  }

  /** An unused name such as `name (2).ext`. */
  private unused(name: string, there: Map<string, Node>): string {
    const ext = /^.+?(\.(?:tar\.)?[^.]{1,16})$/.exec(name)?.[1] ?? ''
    const stem = name.slice(0, name.length - ext.length)
    for (let n = 2; ; n++) {
      const next = `${stem} (${n})${ext}`
      if (!there.has(this.dst.key(next))) return next
    }
  }
}

type Place = { name: string; to: string; at: string; exists: boolean }
