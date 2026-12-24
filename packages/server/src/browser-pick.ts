import { setTimeout as sleep } from 'node:timers/promises'
import { pickOnce, type Mouse, type Picked } from '@pitter/browser'
import { addressOf, type PickedElement } from '@pitter/protocol'
import type { BrowserAgents } from './browser-agent.js'
import type { BrowserService } from './browser.js'
import { readDocUrl } from './browser-docs.js'
import { BrowserError } from './browser-url.js'

/** 앞의 고르기가 멈춰 끝나지 않을 때 기다리는 시간. 보통은 바로 끝난다. */
const OLD_MS = 2000

/** 사용자가 맥의 krill 창에 보이는 페이지에서 요소를 고르게 한다. 한 번에 하나만 고른다. */
export class BrowserPicker {
  private last: { stop: AbortController; done: Promise<unknown> } | undefined

  constructor(
    private readonly browser: BrowserService,
    private readonly agents: BrowserAgents,
  ) {}

  /** 취소하거나, 페이지가 닫히거나, 공간을 다른 쪽이 가져가면 undefined. */
  async pick(pageId: string, signal: AbortSignal): Promise<PickedElement | undefined> {
    const old = this.last
    old?.stop.abort()
    const stop = new AbortController()
    const work = Promise.race(old ? [old.done, sleep(OLD_MS)] : [undefined]).then(() =>
      this.pickNow(pageId, AbortSignal.any([signal, stop.signal]), () => stop.abort()),
    )
    const mine = { stop, done: work.catch(() => {}) }
    this.last = mine
    try {
      return await work
    } finally {
      if (this.last === mine) this.last = undefined
    }
  }

  private async pickNow(pageId: string, signal: AbortSignal, abort: () => void): Promise<PickedElement | undefined> {
    const page = () => {
      const p = this.agents.pickable(pageId)
      return p && !p.sleeping && !p.error ? p : undefined
    }
    if (!page()) throw new BrowserError('page_closed', `고를 수 있는 페이지가 아니다: ${pageId}`)
    const watch = () => {
      if (!page()) abort()
    }
    const mouse = this.browser.holdMouse(pageId)
    this.browser.on('pages', watch)
    try {
      this.browser.focus(pageId)
      const picked = this.browser.isMine(pageId)
        ? await this.mine(pageId, signal, mouse)
        : await this.agents.pickOne(pageId, signal, mouse)
      const now = page()
      if (!picked || signal.aborted || !now) return undefined
      const { rect, secret, url, ...rest } = picked
      const image = secret || !rect ? '' : await this.browser.shot(pageId, rect).catch(() => '')
      // 찍는 사이 다른 쪽이 가져갔으면 보여 주지 않는다.
      if (signal.aborted || !page()) return undefined
      return {
        url: addressOf(now),
        ...(url === now.url ? {} : { frame: readDocUrl(url)?.path ?? url }),
        ...rest,
        ...(image ? { image } : { noImage: secret ? 'secret' : 'failed' }),
      }
    } finally {
      mouse.done()
      this.browser.off('pages', watch)
    }
  }

  private async mine(pageId: string, signal: AbortSignal, mouse: Mouse): Promise<Picked | undefined> {
    const { cdp, done } = await this.browser.inspect(pageId)
    try {
      return await pickOnce(cdp, signal, mouse)
    } finally {
      done()
    }
  }
}
