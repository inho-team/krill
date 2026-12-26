import { PageDriver, type AttachOptions, type Cdp, type PageInput } from '@pitter/browser'
import { UNLOCK_MS, type BrowserPage } from '@pitter/protocol'
import { pickedOf, type Answer, type AskFile, type Driver, type Prompt } from './browser-agent.js'
import { BrowserError } from './browser-url.js'
import type { BrowserService } from './browser.js'

type Hand = Pick<Driver, 'control' | 'input' | 'dispose' | 'pickAt' | 'stepAt'>
type Link = { cdp: Cdp; driver: Hand; /** 이미 열린 문서에도 원격 조작을 켰다. */ started: Promise<void>; done(): void }
type Lent = {
  /** 빌려 간 폰의 등록 ID. */
  device: string
  link: Promise<Link>
  /** 붙어서 그림과 입력이 오갈 수 있다. */
  ready: boolean
  /** 보는 화면이 없을 때부터 센다. */
  timer?: NodeJS.Timeout | undefined
}

/**
 * 폰에 빌려준 내 탭. 관리 잠금을 푼 폰만 빌릴 수 있고(그 판단은 경로가 한다), 빌려준 동안 그 탭은 컴퓨터의 창에서 떨어진다.
 * 한 탭은 한 폰만 쓴다. 폰이 돌려주거나, 잠금이 유지되는 시간만큼 보지 않거나, 등록을 해제하면 돌아온다.
 */
export class LentTabs {
  private readonly all = new Map<string, Lent>()
  /** 돌려받는 중인 탭. 끝난 뒤에 다시 빌려준다. */
  private readonly ending = new Map<string, Promise<void>>()
  private readonly attach: (cdp: Cdp, o: AttachOptions) => Promise<Hand>
  private readonly idleMs: number
  /** 폰에 묻고 알린다. BrowserScreens가 넣는다. */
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

  /** 이 폰이 빌린 탭. */
  of(device: string): string[] {
    return [...this.all].filter(([, l]) => l.device === device).map(([id]) => id)
  }

  /** 폰의 요청이 빌리지 않은 탭을 움직이지 못하게 한다. 있는지도 알리지 않는다. */
  only(pageId: string, device: string): void {
    if (this.holder(pageId) !== device) throw new BrowserError('page_closed', `닫혔거나 없는 페이지다: ${pageId}`)
  }

  /** 다른 폰이 쓰던 것이면 그쪽에서 가져온다. */
  async take(pageId: string, device: string): Promise<void> {
    // 기다리는 사이 다른 폰이 가져가거나 돌려받기가 시작될 수 있다. 기다릴 때마다 처음부터 다시 본다.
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

  /** 컴퓨터의 창으로 돌려놓는다. 폰의 화면은 바로 끊긴다. */
  giveBack(pageId: string): Promise<void> {
    const l = this.all.get(pageId)
    if (!l) return this.ending.get(pageId) ?? Promise.resolve()
    this.all.delete(pageId)
    clearTimeout(l.timer)
    this.browser.refresh()
    const work = l.link
      .then(async ({ driver, started, done }) => {
        await started
        // 원격으로 쓰는 동안 막아 둔 드롭다운과 파일 고르기를 되돌린 뒤에 뗀다.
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

  /** 보는 화면이 있는지. 없는 채로 오래 지나면 돌려받는다. */
  watched(pageId: string, on: boolean): void {
    const l = this.all.get(pageId)
    if (!l) return
    clearTimeout(l.timer)
    if (!on) this.wait(pageId, l)
  }

  /** 화면으로 보낼 수 있는 탭. 아직 붙지 않았으면 쉬는 것으로 준다. */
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
    if (!l) throw new BrowserError('page_closed', `빌려주지 않은 탭이다: ${pageId}`)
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
      // 내 탭의 경고 창은 페이지 정보(prompt)로 알린다. 글을 받는 창과 로그인도 그 길로 답한다.
      onDialog: async () => undefined,
      onPick: async (pick) => pickedOf(await this.prompt(pageId, pick)),
      onFile: (f) => this.file(pageId, f),
    })
    return { cdp, driver, started: driver.control('remote').catch(() => {}), done }
  }

  /** 붙으면 화면을 보내기 시작하게 알린다. 붙지 못하면 빌려주지 않은 것으로 한다. */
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

  /** 빌려준 탭의 페이지를 새로 띄웠다(프로필이나 기기를 바꾼 이동 등). 새 페이지에 다시 붙는다. */
  private woken(pageId: string): void {
    const l = this.all.get(pageId)
    if (!l) return
    this.unlink(l)
    l.ready = false
    this.browser.lend(pageId, true)
    l.link = this.bind(pageId)
    this.follow(pageId, l)
  }

  /** 빌려준 탭이 연 새 창(로그인 팝업 등)은 함께 빌려준다. */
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
