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

/** 앞의 고르기가 멈춰 끝나지 않을 때 기다리는 시간. 보통은 바로 끝난다. */
const OLD_MS = 2000

/** 사용자가 맥의 Pitter 창에 보이는 페이지에서 요소를 고르게 한다. 한 번에 하나만 고른다. */
export class BrowserPicker {
  private last: { stop: AbortController; done: Promise<unknown> } | undefined
  /** 번호를 붙여 둔 페이지. 요소를 찍기 전에 지운다. */
  private readonly marked = new Set<string>()

  constructor(
    private readonly browser: BrowserService,
    private readonly agents: BrowserAgents,
  ) {}

  /** 취소하거나, 페이지가 닫히거나, 공간을 다른 쪽이 가져가면 undefined. copy면 C와 S로도 고른다. */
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

  /** 고른 요소의 바깥이나 안의 요소. 페이지가 정지 화면에 가려 있으므로 그림은 화면이 스스로 자른다. */
  async step(pageId: string, step: BrowserPickStep): Promise<PickedElement | undefined> {
    const picked = await this.after(pageId, () =>
      this.browser.isMine(pageId)
        ? this.attached(pageId, (cdp) => withFrames(cdp, (f) => stepElement(cdp, f, step)))
        : this.agents.stepOne(pageId, step),
    )
    const now = this.page(pageId)
    return picked && now ? shaped(picked, now) : undefined
  }

  /** 이 페이지에 붙인 번호를 바꾼다. 화면은 요소를 고른 뒤마다 다시 붙인다. */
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

  /** 디버거는 한 곳에서만 쓰므로 앞의 일이 끝난 다음에 한다. 고르는 중이면 다 고를 때까지 기다린다. */
  private async after<T>(pageId: string, work: () => Promise<T>): Promise<T> {
    const old = this.last
    const stop = new AbortController()
    // 뒤에 온 고르기가 이 일을 밀어내면, 이 일이 기다리는 고르기를 끝낸다.
    stop.signal.addEventListener('abort', () => old?.stop.abort())
    const run = Promise.resolve(old?.done).then(() => {
      if (!this.page(pageId)) throw new BrowserError('page_closed', `고를 수 있는 페이지가 아니다: ${pageId}`)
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
    if (!page()) throw new BrowserError('page_closed', `고를 수 있는 페이지가 아니다: ${pageId}`)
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
      // 붙여 둔 번호가 그림에 들어가지 않게 한다.
      await this.markNow(pageId, []).catch(() => {})
      const { rect, secret } = picked
      const image = secret || !rect ? '' : await this.browser.shot(pageId, rect).catch(() => '')
      // 찍는 사이 다른 쪽이 가져갔으면 보여 주지 않는다.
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
