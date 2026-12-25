import type { PickedAt } from '@pitter/browser'
import type { BrowserPickAt, BrowserPickStep, PickedElement } from '@pitter/protocol'
import type { BrowserAgents, Driver } from './browser-agent.js'
import type { LentTabs } from './browser-lent.js'
import { shaped } from './browser-pick.js'
import type { BrowserService } from './browser.js'

/** 폰이 조작하는 페이지에서 누른 자리의 요소를 고른다. 어느 폰의 것인지는 경로가 먼저 확인한다. */
export class RemotePicker {
  constructor(
    private readonly browser: BrowserService,
    private readonly agents: BrowserAgents,
    private readonly lent: LentTabs,
  ) {}

  /** 그 자리에 요소가 없으면 undefined. */
  at(pageId: string, at: BrowserPickAt): Promise<PickedElement | undefined> {
    return this.read(pageId, (hand) => hand.pickAt(at))
  }

  step(pageId: string, step: BrowserPickStep): Promise<PickedElement | undefined> {
    return this.read(pageId, (hand) => hand.stepAt(step))
  }

  private async read(
    pageId: string,
    work: (hand: Pick<Driver, 'pickAt' | 'stepAt'>) => Promise<PickedAt | undefined>,
  ): Promise<PickedElement | undefined> {
    const mine = this.browser.isMine(pageId)
    const picked = await work(await (mine ? this.lent : this.agents).remoteHand(pageId))
    // 읽는 사이 닫혔거나 다른 쪽이 가져갔으면 주지 않는다.
    const now = mine ? this.lent.page(pageId) : this.agents.remotePage(pageId)
    if (!picked || !now) return undefined
    const { image, ...rest } = picked
    return shaped(rest, now, image)
  }
}
