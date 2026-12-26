import type { PickedAt } from '@pitter/browser'
import type { BrowserPickAt, BrowserPickStep, PickedElement } from '@pitter/protocol'
import type { BrowserAgents, Driver } from './browser-agent.js'
import type { LentTabs } from './browser-lent.js'
import { shaped } from './browser-pick.js'
import type { BrowserService } from './browser.js'

/** Picks the element at the pressed spot on a page a phone controls. The route checks first which phone it belongs to. */
export class RemotePicker {
  constructor(
    private readonly browser: BrowserService,
    private readonly agents: BrowserAgents,
    private readonly lent: LentTabs,
  ) {}

  /** undefined if there is no element at that spot. */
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
    // If it closed or someone else took over while reading, do not return it.
    const now = mine ? this.lent.page(pageId) : this.agents.remotePage(pageId)
    if (!picked || !now) return undefined
    const { image, ...rest } = picked
    return shaped(rest, now, image)
  }
}
