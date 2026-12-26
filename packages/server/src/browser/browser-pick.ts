import { setTimeout as sleep } from 'node:timers/promises'
import { markElements, pickOnce, stepElement, withFrames, type Cdp, type Picked } from '@pitter/browser'
import {
  addressOf,
  type BrowserMark,
  type BrowserPage,
  type BrowserPickStep,
  type PickedElement,
} from '@pitter/protocol'
import type { BrowserAgents } from './browser-agent.js'
import type { BrowserService } from './browser.js'
import { readDocUrl } from './browser-docs.js'
import { BrowserError } from './browser-url.js'

/** How long to wait when an earlier pick hangs and does not end. Usually it ends right away. */
const OLD_MS = 2000

/** Lets the user pick an element on a page shown in the Pitter window on the Mac. Only one pick at a time. */
export class BrowserPicker {
  private last: { stop: AbortController; done: Promise<unknown> } | undefined
  /** Pages that have numbers attached. Cleared before an element is captured. */
  private readonly marked = new Set<string>()

  constructor(
    private readonly browser: BrowserService,
    private readonly agents: BrowserAgents,
  ) {}

  /** undefined if canceled, the page closes, or someone else takes the space. With copy, C and S also pick. */
  async pick(pageId: string, signal: AbortSignal, copy = false): Promise<PickedElement | undefined> {
    const old = this.last
    old?.stop.abort()
    const stop = new AbortController()
    const work = Promise.race(old ? [old.done, sleep(OLD_MS)] : [undefined]).then(() =>
      this.pickNow(pageId, AbortSignal.any([signal, stop.signal]), () => stop.abort(), copy),
    )
    const mine = { stop, done: work.catch(() => {}) }
    this.last = mine
    try {
      return await work
    } finally {
      if (this.last === mine) this.last = undefined
    }
  }

  /** The element outside or inside the picked one. The page is covered by a still image, so the screen crops the picture itself. */
  async step(pageId: string, step: BrowserPickStep): Promise<PickedElement | undefined> {
    const picked = await this.after(pageId, () =>
      this.browser.isMine(pageId)
        ? this.attached(pageId, (cdp) => withFrames(cdp, (f) => stepElement(cdp, f, step)))
        : this.agents.stepOne(pageId, step),
    )
    const now = this.page(pageId)
    return picked && now ? shaped(picked, now) : undefined
  }

  /** Changes the numbers attached to this page. The screen attaches them again after every pick. */
  mark(pageId: string, marks: BrowserMark[]): Promise<void> {
    return this.after(pageId, () => this.markNow(pageId, marks))
  }

  private async markNow(pageId: string, marks: BrowserMark[]): Promise<void> {
    if (!marks.length && !this.marked.has(pageId)) return
    if (marks.length) this.marked.add(pageId)
    else this.marked.delete(pageId)
    if (this.browser.isMine(pageId))
      await this.attached(pageId, (cdp) => withFrames(cdp, (f) => markElements(cdp, f, marks)))
    else await this.agents.mark(pageId, marks)
  }

  private page(pageId: string): BrowserPage | undefined {
    const p = this.agents.pickable(pageId)
    return p && !p.sleeping && !p.error ? p : undefined
  }

  /** The debugger can be used in only one place, so this runs after the previous work. If a pick is in progress, it waits for the pick to finish. */
  private async after<T>(pageId: string, work: () => Promise<T>): Promise<T> {
    const old = this.last
    const stop = new AbortController()
    // If a later pick pushes this work aside, end the pick this work is waiting for.
    stop.signal.addEventListener('abort', () => old?.stop.abort())
    const run = Promise.resolve(old?.done).then(() => {
      if (!this.page(pageId)) throw new BrowserError('page_closed', `Elements cannot be picked on this page: ${pageId}`)
      return work()
    })
    const mine = { stop, done: run.catch(() => {}) }
    this.last = mine
    try {
      return await run
    } finally {
      if (this.last === mine) this.last = undefined
    }
  }

  private async pickNow(
    pageId: string,
    signal: AbortSignal,
    abort: () => void,
    copy: boolean,
  ): Promise<PickedElement | undefined> {
    const page = () => this.page(pageId)
    if (!page()) throw new BrowserError('page_closed', `Elements cannot be picked on this page: ${pageId}`)
    const watch = () => {
      if (!page()) abort()
    }
    const mouse = this.browser.holdMouse(pageId, copy)
    this.browser.on('pages', watch)
    try {
      this.browser.focus(pageId)
      const picked = this.browser.isMine(pageId)
        ? await this.attached(pageId, (cdp) => pickOnce(cdp, signal, mouse))
        : await this.agents.pickOne(pageId, signal, mouse)
      const now = page()
      if (!picked || signal.aborted || !now) return undefined
      // Keep the attached numbers out of the picture.
      await this.markNow(pageId, []).catch(() => {})
      const { rect, secret } = picked
      const image = secret || !rect ? '' : await this.browser.shot(pageId, rect).catch(() => '')
      // If someone else took over while capturing, do not show it.
      if (signal.aborted || !page()) return undefined
      return shaped(picked, now, image)
    } finally {
      mouse.done()
      this.browser.off('pages', watch)
    }
  }

  private async attached<T>(pageId: string, work: (cdp: Cdp) => Promise<T>): Promise<T> {
    const { cdp, done } = await this.browser.inspect(pageId)
    try {
      return await work(cdp)
    } finally {
      done()
    }
  }
}

export function shaped({ rect: _rect, secret, url, ...rest }: Picked, now: BrowserPage, image = ''): PickedElement {
  return {
    ...rest,
    url: addressOf(now),
    ...(url === now.url ? {} : { frame: readDocUrl(url)?.path ?? url }),
    ...(image ? { image } : { noImage: secret ? 'secret' : 'failed' }),
  }
}
