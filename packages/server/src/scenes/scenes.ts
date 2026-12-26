// 3D scenes (design: pitter-3d-tab). Scene code is never run on the server and is handled only as files.
import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  checkSceneFiles,
  SCENE_KEEP_VERSIONS,
  sceneBytes,
  sceneCanonical,
  SceneName,
  SceneRefused,
  type CliSceneSaved,
  type CliSceneSource,
  type Scene,
  type SceneFiles,
  type SceneManifest,
  type SceneSnapshot,
} from '@pitter/protocol'
import type { PlaceData, SceneSource } from '@pitter/scene'
import type { Store } from '../storage/store.js'

/** Why a scene cannot be handled. status is the HTTP status. */
export class SceneError extends Error {
  constructor(
    readonly code: 'bad_request' | 'not_found',
    message: string,
  ) {
    super(message)
  }
  get status(): 400 | 404 {
    return this.code === 'not_found' ? 404 : 400
  }
}

export type ScenesOptions = {
  store: Pick<Store, 'scenes'>
  /** Folder that holds the scene files. */
  dir: string
  /** Bundled scene kit (kit.js and places). Without it, scenes cannot be opened. */
  kitDir: string | undefined
  log: (line: string) => void
  now?: () => number
}

const MAP_CREDIT = 'Map © OpenStreetMap contributors'
const last = (s: Scene) => s.versions.at(-1)!

/** The `scenes` event announces that the list changed. */
export class SceneService extends EventEmitter {
  private readonly scenes: Map<string, Scene>
  private readonly now: () => number

  constructor(private readonly o: ScenesOptions) {
    super()
    this.setMaxListeners(0)
    this.now = o.now ?? Date.now
    this.scenes = new Map(o.store.scenes.list().map((s) => [s.name, s]))
  }

  get available(): boolean {
    return this.o.kitDir !== undefined && existsSync(join(this.o.kitDir, 'kit.js'))
  }

  snapshot(): SceneSnapshot {
    return { available: this.available, scenes: structuredClone(this.list()) }
  }

  /** Most recently changed first. */
  list(): Scene[] {
    return [...this.scenes.values()].sort((a, b) => last(b).at - last(a).at)
  }

  /** Saves a new scene or a new version. The list changes only after all files are written, so a failure leaves the previous version intact. */
  save(files: SceneFiles): CliSceneSaved {
    let manifest: SceneManifest
    try {
      manifest = checkSceneFiles(files)
    } catch (e) {
      if (e instanceof SceneRefused) throw new SceneError('bad_request', e.message)
      throw e
    }
    if (manifest.place) this.place(manifest.place.id)
    const { name } = manifest
    const old = this.scenes.get(name)
    const hash = createHash('sha256').update(sceneCanonical(files)).digest('hex')
    if (old && last(old).hash === hash) return { scene: structuredClone(old), n: last(old).n, same: true }

    const at = this.now()
    const n = old ? last(old).n + 1 : 1
    const version = {
      n,
      hash,
      title: manifest.title,
      files: Object.keys(files).length,
      bytes: sceneBytes(files),
      at,
    }
    const versions = [...(old?.versions ?? []), version]
    const scene: Scene = { name, versions: versions.slice(-SCENE_KEEP_VERSIONS), createdAt: old?.createdAt ?? at }
    const dir = this.folder(name, n)
    const tmp = join(this.o.dir, `.tmp-${randomUUID()}`)
    try {
      for (const [path, body] of Object.entries(files)) {
        const file = join(tmp, ...path.split('/'))
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
        writeFileSync(file, Buffer.from(body, 'base64'), { mode: 0o600 })
      }
      // A folder whose number is not in the list is an unfinished save.
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dirname(dir), { recursive: true, mode: 0o700 })
      renameSync(tmp, dir)
      this.o.store.scenes.save(name, scene, scene.createdAt)
    } catch (e) {
      rmSync(tmp, { recursive: true, force: true })
      rmSync(dir, { recursive: true, force: true })
      throw e
    }
    this.scenes.set(name, scene)
    for (const v of versions.slice(0, -SCENE_KEEP_VERSIONS)) this.discard(this.folder(name, v.n))
    this.emit('scenes', this.snapshot())
    return { scene: structuredClone(scene), n, same: false }
  }

  /** The user deletes it on the screen. */
  delete(name: string): void {
    this.get(name)
    this.o.store.scenes.delete(name)
    this.scenes.delete(name)
    this.discard(join(this.o.dir, name))
    this.emit('scenes', this.snapshot())
  }

  /** The files of a version. Without n, the most recent version. */
  source(name: string, n?: number): CliSceneSource {
    const scene = this.get(name)
    const v = n === undefined ? last(scene) : scene.versions.find((x) => x.n === n)
    if (!v) throw new SceneError('not_found', `${name} has no version ${n}.`)
    const files: SceneFiles = {}
    const walk = (dir: string, prefix: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(dir, e.name), `${prefix}${e.name}/`)
        else if (e.isFile()) files[prefix + e.name] = readFileSync(join(dir, e.name)).toString('base64')
      }
    }
    try {
      walk(this.folder(name, v.n), '')
    } catch {
      throw new SceneError('not_found', `Could not read the files of ${name} version ${v.n}.`)
    }
    return { name, n: v.n, files }
  }

  /** What is passed to the frame. The kit is given separately. */
  load(name: string, n?: number): SceneSource {
    const src = this.source(name, n)
    const m = checkSceneFiles(src.files)
    const start = m.place?.start
    return {
      n: src.n,
      settings: {
        title: m.title,
        ...(start ? { start: { x: start[0], z: start[1], heading: start[2] ?? 0 } } : {}),
        ...(m.traffic === undefined ? {} : { traffic: m.traffic }),
        ...(m.people === undefined ? {} : { people: m.people }),
        ...(m.snow === undefined ? {} : { snow: m.snow }),
        ...(m.signs === undefined ? {} : { signs: m.signs }),
      },
      place: m.place ? this.place(m.place.id) : null,
      files: src.files,
      credits: [...(m.place ? [MAP_CREDIT] : []), ...(m.credits ?? [])],
    }
  }

  kit(): string {
    if (!this.available) throw new SceneError('bad_request', 'This Pitter app has no 3D scene kit.')
    return readFileSync(join(this.o.kitDir!, 'kit.js'), 'utf8')
  }

  private place(id: string): PlaceData {
    this.kit()
    const dir = join(this.o.kitDir!, 'places')
    const ids = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -5))
    if (!ids.includes(id))
      throw new SceneError('bad_request', `Unknown place: ${id}. Places available now: ${ids.join(', ')}`)
    return JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8')) as PlaceData
  }

  private get(name: string): Scene {
    const scene = SceneName.safeParse(name).success ? this.scenes.get(name) : undefined
    if (!scene) throw new SceneError('not_found', `No such scene: ${name.slice(0, 80)}`)
    return scene
  }

  private folder(name: string, n: number): string {
    return join(this.o.dir, name, String(n))
  }

  /** These files are already off the list, so failing to delete them does not affect the scene. */
  private discard(dir: string): void {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch (e) {
      this.o.log(`could not delete scene files: ${(e as NodeJS.ErrnoException).code ?? 'unknown error'}`)
    }
  }
}
