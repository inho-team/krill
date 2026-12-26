// Pitter 화면을 찍는다. 켜 둔 창이 아니라 예시 데이터로 연 화면을 브라우저 공간에서 찍어 사용자의 창을 건드리지 않는다.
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

/** 몇 번째 동작에서 멈췄는지 알린다. 입력한 글은 옮기지 않는다. */
function stepFailed(n: number, step: CaptureStep, e: unknown): unknown {
  return e instanceof ActionError ? new ActionError(e.code, `${n}번째 동작(${step.do})에서 멈췄다: ${e.message}`) : e
}

export class Captures {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly browser: Pick<BrowserAgents, 'create' | 'start' | 'act' | 'setSize' | 'finish'>,
    private readonly opts: { webRoot?: string | undefined; menus?: CaptureMenus | undefined; now?: () => number },
  ) {}

  /** 찍을 수 있는 화면. 웹 파일과 함께 배포되어 화면과 목록이 어긋나지 않는다. */
  screens(): DemoScreen[] {
    let text: string
    try {
      text = readFileSync(join(this.root(), 'demo-screens.json'), 'utf8')
    } catch (e) {
      if (e instanceof ActionError) throw e
      throw new ActionError('not_found', '이 Pitter에는 화면 목록이 없다. 앱을 새 판으로 바꾼다.')
    }
    return DemoScreens.parse(JSON.parse(text))
  }

  menu(which: CaptureMenu, lang: 'ko' | 'en'): MenuLine[] {
    if (!this.opts.menus) throw new ActionError('not_found', '이 Pitter에는 메뉴가 없다. 데스크톱 앱에서만 읽는다.')
    return this.opts.menus(which, lang)
  }

  /** 한 번에 하나씩 한다. 차례를 기다리다 끊긴 요청은 시작하지 않는다. */
  shot(q: CliCaptureShot, signal: AbortSignal): Promise<CliCaptured> {
    const work = this.queue.then(() => this.run(q, signal))
    this.queue = work.catch(() => undefined)
    return work
  }

  private root(): string {
    if (this.opts.webRoot) return this.opts.webRoot
    throw new ActionError('not_found', '이 Pitter에는 웹 화면 파일이 없다.')
  }

  private async run(q: CliCaptureShot, signal: AbortSignal): Promise<CliCaptured> {
    signal.throwIfAborted()
    const screens = this.screens()
    const screen = screens.find((s) => s.id === q.screen)
    if (!screen)
      throw new ActionError(
        'not_found',
        `모르는 화면: ${q.screen}. 쓸 수 있는 화면: ${screens.map((s) => s.id).join(', ')}`,
      )
    const size = q.size ?? screen.size ?? CAPTURE_SIZE
    const site = await openDemoSite(this.root())
    let space: string | undefined
    try {
      space = this.browser.create({ name: `화면 캡처: ${screen.name.ko}` }).id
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
