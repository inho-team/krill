// Captures a scene. Briefly opens a browser space and shows the same document as the 3D tab.
import { randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { BrowserPageAction, CliSceneShot, CliSceneShotResult, SceneSpot } from '@pitter/protocol'
import { SCENE_CSP, sceneDocument, type View } from '@pitter/scene'
import type { BrowserAgents } from '../browser/browser-agent.js'
import type { SceneService } from './scenes.js'

const READY_MS = 30_000
const SEEN = 'loc=css:html[data-scene="error"], html[data-scene="ready"][data-fps]'
const STATE = `(() => { const d = document.documentElement.dataset
  return { scene: d.scene ?? '', error: d.error ?? '', fps: d.fps ?? '' } })()`

const radians = (deg: number) => (deg * Math.PI) / 180
export const viewOf = (s: SceneSpot): View => ({
  x: s.x,
  z: s.z,
  y: s.height ?? 1.62,
  yaw: -radians(s.heading),
  pitch: radians(s.pitch ?? (s.height === undefined ? 0 : -16)),
  drone: s.height !== undefined,
})

/** Serves one document once on a temporary port of this computer. The response is also sandboxed so it matches the frame in the 3D tab. */
async function serveOnce(html: string): Promise<{ url: string; server: Server }> {
  const path = `/${randomBytes(24).toString('base64url')}`
  let left = 1
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== path || left-- <= 0) return void res.writeHead(404).end()
    res
      .writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': `${SCENE_CSP}; sandbox allow-scripts`,
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      })
      .end(html)
  })
  await new Promise<void>((ok, bad) => server.once('error', bad).listen(0, '127.0.0.1', ok))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, server }
}

export class SceneShots {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly scenes: SceneService,
    private readonly browser: Pick<BrowserAgents, 'create' | 'start' | 'act' | 'finish'>,
    private readonly readyMs = READY_MS,
  ) {}

  /** Captures one at a time so they do not share the GPU. */
  take(name: string, q: CliSceneShot): Promise<CliSceneShotResult> {
    const run = this.queue.then(() => this.shoot(name, q))
    this.queue = run.catch(() => undefined)
    return run
  }

  private async shoot(name: string, q: CliSceneShot): Promise<CliSceneShotResult> {
    const kit = this.scenes.kit()
    const { n, ...source } = this.scenes.load(name, q.n)
    const html = sceneDocument({ kit, ...source, ...(q.view ? { view: viewOf(q.view) } : {}), shot: true })
    const { url, server } = await serveOnce(html)
    let space: string | undefined
    try {
      space = this.browser.create({ name: `3D check: ${source.settings.title}`.slice(0, 80) }).id
      const run = this.browser.start(space)
      const { page = 'p1' } = await this.browser.act(run.id, { open: url })
      const act = async (action: BrowserPageAction) =>
        (await this.browser.act(run.id, { page, action })).receipt.value as unknown
      // Even if the first screen never appears, return the screen at that moment and the reason.
      await act({ do: 'waitForSelector', target: SEEN, timeout: this.readyMs }).catch((e: unknown) => {
        if ((e as { code?: string }).code !== 'timeout') throw e
      })
      const s = (await act({ do: 'evaluate', code: STATE })) as { scene: string; error: string; fps: string }
      const png = String(await act({ do: 'screenshot' }))
      return {
        n,
        png,
        ready: s.scene === 'ready',
        fps: s.fps ? Number(s.fps) : null,
        error: s.error || (s.scene ? null : `The first screen did not appear within ${this.readyMs / 1000} seconds.`),
      }
    } finally {
      server.close()
      server.closeAllConnections()
      if (space) await this.browser.finish(space).catch(() => undefined)
    }
  }
}
