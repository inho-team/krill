import { PageDriver, type AttachOptions, type Cdp, type PageInput } from '@pitter/browser'
import { UNLOCK_MS, type BrowserPage } from '@pitter/protocol'
import { pickedOf, type Answer, type AskFile, type Driver, type Prompt } from './browser-agent.js'
import { BrowserError } from './browser-url.js'
import type { BrowserService } from './browser.js'

type Hand = Pick<Driver, 'control' | 'input' | 'dispose' | 'pickAt' | 'stepAt'>
type Link = {
  cdp: Cdp
  driver: Hand
  /** Remote control was turned on for documents already open too. */ started: Promise<void>
  done(): void
}
type Lent = {
  /** Registration ID of the phone that borrowed it. */
  device: string
  link: Promise<Link>
  /** Attached, so images and input can flow. */
  ready: boolean
  /** Counted from when no screen is watching. */
  timer?: NodeJS.Timeout | undefined
}

/**
 * My tabs lent to a phone. Only a phone that opened the admin lock can borrow (the routes decide that), and while lent the tab is detached from the computer's window.
 * One phone uses a tab at a time. It returns when the phone gives it back, does not view it for as long as the lock stays open, or is unregistered.
 */
export class LentTabs {
  private readonly all = new Map<string, Lent>()
  /** Tabs being taken back. They can be lent again after that finishes. */
  private readonly ending = new Map<string, Promise<void>>()
  private readonly attach: (cdp: Cdp, o: AttachOptions) => Promise<Hand>
  private readonly idleMs: number
  /** Asks and notifies the phone. Set by BrowserScreens. */
  prompt: (pageId: string, p: Prompt) => Promise<Answer | undefined> = async () => undefined
  file: AskFile = async () => undefined

  constructor(
    private readonly browser: BrowserService,
    opts: { attach?: (cdp: Cdp, o: AttachOptions) => Promise<Hand>; idleMs?: number } = {},
  ) {
    this.attach = opts.attach ?? ((cdp, o) => PageDriver.attach(cdp, o))
    this.idleMs = opts.idleMs ?? UNLOCK_MS
    browser.on('mineOpened', (id: string) => this.opened(id))
    browser.on('mineWoken', (id: string) => this.woken(id))
    browser.on('pages', () => {
      for (const [id, l] of this.all) if (!browser.myPage(id)) this.drop(id, l)
    })
  }

  holder(pageId: string): string | undefined {
    return this.all.get(pageId)?.device
  }

  /** Tabs borrowed by this phone. */
  of(device: string): string[] {
    return [...this.all].filter(([, l]) => l.device === device).map(([id]) => id)
  }

  /** Keeps a phone's request from moving a tab it did not borrow. Does not even reveal whether the tab exists. */
  only(pageId: string, device: string): void {
    if (this.holder(pageId) !== device)
      throw new BrowserError('page_closed', `This page is closed or does not exist: ${pageId}`)
  }

  /** If another phone was using it, takes it from there. */
  async take(pageId: string, device: string): Promise<void> {
    // While waiting, another phone may take it or a return may start. Check from the beginning after every wait.
    for (;;) {
      const ending = this.ending.get(pageId)
      const holder = this.holder(pageId)
      if (ending) await ending
      else if (holder === device) return
      else if (holder !== undefined) await this.giveBack(pageId)
      else break
    }
    this.lend(pageId, device)
  }

  private lend(pageId: string, device: string): void {
    this.browser.lend(pageId, true)
    const l: Lent = { device, link: this.bind(pageId), ready: false }
    this.all.set(pageId, l)
    this.wait(pageId, l)
    this.follow(pageId, l)
  }

  /** Puts it back in the computer's window. The phone's screen is cut right away. */
  giveBack(pageId: string): Promise<void> {
    const l = this.all.get(pageId)
    if (!l) return this.ending.get(pageId) ?? Promise.resolve()
    this.all.delete(pageId)
    clearTimeout(l.timer)
    this.browser.refresh()
    const work = l.link
      .then(async ({ driver, started, done }) => {
        await started
        // Detach after undoing the dropdown and file picker blocking used during remote control.
        await driver.control('user').catch(() => {})
        driver.dispose()
        done()
      })
      .catch(() => {})
      .then(() => {
        this.ending.delete(pageId)
        if (this.browser.myPage(pageId)) this.browser.lend(pageId, false)
      })
    this.ending.set(pageId, work)
    return work
  }

  async giveBackAll(device?: string): Promise<void> {
    const ids = device === undefined ? [...this.all.keys()] : this.of(device)
    await Promise.all(ids.map((id) => this.giveBack(id)))
  }

  /** Whether a screen is watching. After long enough without one, takes the tab back. */
  watched(pageId: string, on: boolean): void {
    const l = this.all.get(pageId)
    if (!l) return
    clearTimeout(l.timer)
    if (!on) this.wait(pageId, l)
  }

  /** Tabs that can be sent to a screen. If not attached yet, given as resting. */
  page(pageId: string): BrowserPage | undefined {
    const l = this.all.get(pageId)
    const page = l && this.browser.myPage(pageId)
    return page && !l.ready ? { ...page, sleeping: true } : page
  }

  async cdp(pageId: string): Promise<Cdp> {
    return (await this.linkOf(pageId)).cdp
  }

  async remoteHand(pageId: string): Promise<Pick<Driver, 'pickAt' | 'stepAt'>> {
    return (await this.linkOf(pageId)).driver
  }

  private linkOf(pageId: string): Promise<Link> {
    const l = this.all.get(pageId)
    if (!l) throw new BrowserError('page_closed', `This tab is not lent out: ${pageId}`)
    return l.link
  }

  remote(pageId: string): boolean {
    return this.all.has(pageId)
  }

  input(pageId: string, m: PageInput): void {
    const l = this.all.get(pageId)
    void l?.link.then(
      ({ driver }) => this.all.get(pageId) === l && driver.input(m),
      () => {},
    )
  }

  resize(pageId: string, size: { width: number; height: number }): void {
    if (this.remote(pageId)) this.browser.resize(pageId, size)
  }

  private async bind(pageId: string): Promise<Link> {
    const { cdp, done } = await this.browser.inspect(pageId)
    const driver = await this.attach(cdp, {
      who: 'remote',
      // Dialogs on my tab are reported in the page information (prompt). Text dialogs and sign-ins are answered that way too.
      onDialog: async () => undefined,
      onPick: async (pick) => pickedOf(await this.prompt(pageId, pick)),
      onFile: (f) => this.file(pageId, f),
    })
    return { cdp, driver, started: driver.control('remote').catch(() => {}), done }
  }

  /** Once attached, tells it to start sending the screen. If it cannot attach, treats it as not lent. */
  private follow(pageId: string, l: Lent): void {
    const { link } = l
    const mine = () => this.all.get(pageId) === l && l.link === link
    link.then(
      () => {
        if (!mine()) return
        l.ready = true
        this.browser.refresh()
      },
      () => void (mine() && this.giveBack(pageId)),
    )
  }

  /** The page of a lent tab was created anew (such as a move that changed the profile or device). Attaches again to the new page. */
  private woken(pageId: string): void {
    const l = this.all.get(pageId)
    if (!l) return
    this.unlink(l)
    l.ready = false
    this.browser.lend(pageId, true)
    l.link = this.bind(pageId)
    this.follow(pageId, l)
  }

  /** New windows opened by a lent tab (such as sign-in popups) are lent together. */
  private opened(pageId: string): void {
    const page = this.browser.myPage(pageId)
    const device = page?.openerId && !page.background ? this.holder(page.openerId) : undefined
    if (device !== undefined) this.lend(pageId, device)
  }

  private drop(pageId: string, l: Lent): void {
    this.all.delete(pageId)
    clearTimeout(l.timer)
    this.unlink(l)
  }

  private unlink(l: Lent): void {
    void l.link.then(
      ({ driver, done }) => {
        driver.dispose()
        done()
      },
      () => {},
    )
  }

  private wait(pageId: string, l: Lent): void {
    l.timer = setTimeout(() => void this.giveBack(pageId), this.idleMs)
    l.timer.unref()
  }
}
