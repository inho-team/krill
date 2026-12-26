// Takes pictures of Pitter screens. It opens sample data in a browser space, so the user's window is never touched.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ActionError } from '@pitter/browser'
import {
  CAPTURE_SIZE,
  DemoScreens,
  type BrowserPageAction,
  type CaptureMenu,
  type CaptureStep,
  type CliCaptured,
  type CliCaptureShot,
  type DemoScreen,
  type MenuLine,
} from '@pitter/protocol'
import type { BrowserAgents } from '../browser/browser-agent.js'
import { openDemoSite } from './demo-site.js'

const READY_MS = 30_000

export type CaptureMenus = (which: CaptureMenu, lang: 'ko' | 'en') => MenuLine[]

function demoUrl(site: string, screen: DemoScreen, q: CliCaptureShot): string {
  const url = new URL(site)
  const values = { ...screen.query, mock: '1', lang: q.lang, skin: q.skin, theme: q.theme }
  for (const [k, v] of Object.entries(values)) if (v !== undefined) url.searchParams.set(k, v)
  return url.href
}

/** Names the step that failed, without repeating the typed text. */
function stepFailed(n: number, step: CaptureStep, e: unknown): unknown {
  return e instanceof ActionError ? new ActionError(e.code, `Stopped at step ${n} (${step.do}): ${e.message}`) : e
}

export class Captures {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly browser: Pick<BrowserAgents, 'create' | 'start' | 'act' | 'setSize' | 'finish'>,
    private readonly opts: { webRoot?: string | undefined; menus?: CaptureMenus | undefined; now?: () => number },
  ) {}

  /** The available screens. The list ships with the web files, so the two always match. */
  screens(): DemoScreen[] {
    let text: string
    try {
      text = readFileSync(join(this.root(), 'demo-screens.json'), 'utf8')
    } catch (e) {
      if (e instanceof ActionError) throw e
      throw new ActionError('not_found', 'This Pitter has no screen list. Update the app.')
    }
    return DemoScreens.parse(JSON.parse(text))
  }

  menu(which: CaptureMenu, lang: 'ko' | 'en'): MenuLine[] {
    if (!this.opts.menus) throw new ActionError('not_found', 'This Pitter has no menus. Only the desktop app does.')
    return this.opts.menus(which, lang)
  }

  /** Runs one at a time. A request that disconnects while waiting never starts. */
  shot(q: CliCaptureShot, signal: AbortSignal): Promise<CliCaptured> {
    const work = this.queue.then(() => this.run(q, signal))
    this.queue = work.catch(() => undefined)
    return work
  }

  private root(): string {
    if (this.opts.webRoot) return this.opts.webRoot
    throw new ActionError('not_found', 'This Pitter has no web files.')
  }

  private async run(q: CliCaptureShot, signal: AbortSignal): Promise<CliCaptured> {
    signal.throwIfAborted()
    const screens = this.screens()
    const screen = screens.find((s) => s.id === q.screen)
    if (!screen)
      throw new ActionError(
        'not_found',
        `Unknown screen: ${q.screen}. Available screens: ${screens.map((s) => s.id).join(', ')}`,
      )
    const size = q.size ?? screen.size ?? CAPTURE_SIZE
    const site = await openDemoSite(this.root())
    let space: string | undefined
    try {
      space = this.browser.create({ name: `Capture: ${screen.name.en}` }).id
      const run = this.browser.start(space)
      signal.addEventListener('abort', run.end)
      try {
        this.browser.setSize(run.id, size)
        const shots = await this.take(run.id, demoUrl(site.url, screen, q), screen, q.steps)
        return { screen: screen.id, name: screen.name[q.lang], size, shots }
      } finally {
        signal.removeEventListener('abort', run.end)
        run.end()
      }
    } finally {
      if (space) await this.browser.finish(space).catch(() => undefined)
      site.close()
    }
  }

  private async take(
    run: string,
    url: string,
    screen: DemoScreen,
    steps: CaptureStep[],
  ): Promise<CliCaptured['shots']> {
    const now = this.opts.now ?? Date.now
    const { page = 'p1' } = await this.browser.act(run, { open: url })
    const from = now()
    const act = async (action: BrowserPageAction) => (await this.browser.act(run, { page, action })).receipt.value
    const shots: CliCaptured['shots'] = []
    const shoot = async () => void shots.push({ png: String(await act({ do: 'screenshot' })), at: now() - from })
    for (const step of screen.steps) await act(step)
    await act({ do: 'waitForSelector', target: screen.ready, timeout: READY_MS })
    for (const [i, step] of steps.entries())
      await (step.do === 'screenshot' ? shoot() : act(step)).catch((e: unknown) => {
        throw stepFailed(i + 1, step, e)
      })
    if (steps.at(-1)?.do !== 'screenshot') await shoot()
    return shots
  }
}
