import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { BrowserPage, BrowserSnapshot } from '@krill/protocol'
import { BrowserError, isAllowedRequest, parseAddress } from './browser-url.js'

/** 페이지를 실제로 띄우는 쪽(Electron). 공간과 한도는 모르고 시키는 일만 한다. */
export interface BrowserHost {
  bind(events: BrowserHostEvents): void
  open(p: { pageId: string; spaceId: string; owner: BrowserOwner; url: string }): void
  navigate(pageId: string, url: string): void
  back(pageId: string): void
  reload(pageId: string): void
  close(pageId: string): void
  /** 공간의 로그인 저장소와 받은 파일을 지운다. 페이지를 모두 닫은 뒤 부른다. */
  dropSpace(spaceId: string): Promise<void>
}

export type BrowserOwner = 'user' | 'agent'
export type PagePatch = Partial<Pick<BrowserPage, 'url' | 'title' | 'loading' | 'canGoBack'>> & {
  /** null이면 오류를 지운다. */
  error?: BrowserPage['error'] | null
}

export interface BrowserHostEvents {
  state(pageId: string, patch: PagePatch): void
  /** 페이지가 새 창을 연다. 같은 공간의 새 페이지 id를 주거나, 거절하면 undefined. */
  popup(openerId: string, url: string, background: boolean): string | undefined
  /** 페이지가 스스로 닫혔다. */
  closed(pageId: string): void
  allows(url: string): boolean
}

type Space = { id: string; owner: BrowserOwner; name: string; seq: number; pages: Map<string, BrowserPage> }

const TABS_KEY = 'browser.tabs'
const MAX_PAGES: Record<BrowserOwner, number> = { user: 20, agent: 5 }
/** 페이지가 떠 있는 에이전트 공간의 최대 수. 하나에 80~90MB쯤 든다(0단계 측정). */
const MAX_AGENT_SPACES = 4

/** 공간과 페이지의 유일한 기준. 내 탭이 바뀌면 'pages'를 낸다. */
export class BrowserService extends EventEmitter {
  private readonly me: Space = { id: 'me', owner: 'user', name: '', seq: 0, pages: new Map() }
  private readonly spaces = new Map<string, Space>([['me', this.me]])
  private closing = false
  /** 마지막으로 저장한 탭 주소. 제목만 바뀔 때는 다시 쓰지 않는다. */
  private saved = ''

  constructor(
    private readonly opts: {
      store: { getSetting<T>(key: string, fallback: T): T; setSetting(key: string, value: unknown): void }
      host?: BrowserHost
      krillPorts: () => number[]
    },
  ) {
    super()
    this.setMaxListeners(0)
    if (!opts.host) return
    opts.host.bind({
      state: (id, patch) => this.onState(id, patch),
      popup: (openerId, url, background) => this.onPopup(openerId, url, background),
      closed: (id) => {
        const space = this.spaceOf(id)
        if (space) this.remove(space, id)
      },
      allows: (url) => isAllowedRequest(url, opts.krillPorts()),
    })
    const saved = opts.store.getSetting<unknown>(TABS_KEY, [])
    for (const raw of Array.isArray(saved) ? saved.slice(0, MAX_PAGES.user) : []) {
      try {
        this.add(this.me, { url: this.address(String(raw)), loading: false, sleeping: true })
      } catch {
        // 지금은 열 수 없는 주소(막은 포트 등)는 건너뛴다.
      }
    }
  }

  snapshot(): BrowserSnapshot {
    return { available: !!this.opts.host, pages: [...this.me.pages.values()] }
  }

  openMine(address: string): BrowserPage {
    return this.openIn(this.me, address)
  }

  navigate(pageId: string, address: string): void {
    const page = this.mine(pageId)
    const url = this.address(address)
    if (page.sleeping) return this.wake(page, url)
    // 느린 페이지도 바로 새 주소와 읽는 중을 보인다. 이동이 끝나면 호스트가 실제 주소를 알린다.
    this.onState(pageId, { url, loading: true, error: null })
    this.host().navigate(pageId, url)
  }

  back(pageId: string): void {
    this.mine(pageId)
    this.host().back(pageId)
  }

  /** 새로고침. 잠든 탭이면 연다. */
  reload(pageId: string): void {
    const page = this.mine(pageId)
    if (page.sleeping) return this.wake(page, page.url)
    this.host().reload(pageId)
  }

  closePage(pageId: string): void {
    const page = this.mine(pageId)
    this.remove(this.me, pageId)
    if (!page.sleeping) this.host().close(pageId)
  }

  createSpace(name: string): { id: string } {
    this.host()
    const id = `sp_${randomBytes(12).toString('base64url')}`
    this.spaces.set(id, { id, owner: 'agent', name, seq: 0, pages: new Map() })
    return { id }
  }

  openPage(spaceId: string, address: string): BrowserPage {
    return this.openIn(this.agentSpace(spaceId), address)
  }

  async closeSpace(spaceId: string): Promise<void> {
    const space = this.agentSpace(spaceId)
    this.spaces.delete(spaceId)
    for (const id of space.pages.keys()) this.host().close(id)
    await this.host().dropSpace(spaceId)
  }

  /** 앱을 끌 때. 저장한 탭 주소는 남긴다. */
  async close(): Promise<void> {
    if (!this.opts.host) return
    this.closing = true
    for (const [id, page] of this.me.pages) if (!page.sleeping) this.opts.host.close(id)
    await Promise.all([...this.spaces.keys()].filter((id) => id !== 'me').map((id) => this.closeSpace(id)))
  }

  private host(): BrowserHost {
    if (!this.opts.host) throw new BrowserError('browser_unavailable', '이 환경에서는 브라우저를 쓸 수 없다.')
    return this.opts.host
  }

  private address(text: string): string {
    const url = parseAddress(text)
    if (!isAllowedRequest(url, this.opts.krillPorts()))
      throw new BrowserError('blocked_url', 'krill 자신의 포트는 열 수 없다.')
    return url
  }

  private agentSpace(id: string): Space {
    const space = this.spaces.get(id)
    if (space?.owner !== 'agent') throw new BrowserError('space_closed', `닫혔거나 없는 공간이다: ${id}`)
    return space
  }

  private mine(pageId: string): BrowserPage {
    const page = this.me.pages.get(pageId)
    if (!page) throw new BrowserError('page_closed', `닫혔거나 없는 페이지다: ${pageId}`)
    return page
  }

  private spaceOf(pageId: string): Space | undefined {
    if (this.closing) return undefined
    for (const s of this.spaces.values()) if (s.pages.has(pageId)) return s
    return undefined
  }

  private openIn(space: Space, address: string): BrowserPage {
    const host = this.host()
    const url = this.address(address)
    this.checkLimit(space)
    const page = this.add(space, { url, loading: true })
    host.open({ pageId: page.id, spaceId: space.id, owner: space.owner, url })
    return space.pages.get(page.id) ?? page
  }

  private checkLimit(space: Space): void {
    const max = MAX_PAGES[space.owner]
    if (space.pages.size >= max)
      throw new BrowserError('limit_reached', `한 공간에는 페이지를 ${max}개까지 열 수 있다. 쓰지 않는 것을 닫는다.`)
    if (space.owner === 'user' || space.pages.size > 0) return
    const busy = [...this.spaces.values()].filter((s) => s.owner === 'agent' && s.pages.size > 0).length
    if (busy >= MAX_AGENT_SPACES)
      throw new BrowserError(
        'limit_reached',
        `에이전트 공간은 ${MAX_AGENT_SPACES}개까지 쓸 수 있다. 다른 공간이 끝난 뒤 연다.`,
      )
  }

  private add(space: Space, init: Pick<BrowserPage, 'url' | 'loading'> & Partial<BrowserPage>): BrowserPage {
    const page: BrowserPage = { id: `${space.id}-p${++space.seq}`, title: '', canGoBack: false, ...init }
    space.pages.set(page.id, page)
    this.changed(space)
    return page
  }

  private wake(page: BrowserPage, url: string): void {
    const { sleeping: _, ...rest } = page
    this.me.pages.set(page.id, { ...rest, url, loading: true })
    this.host().open({ pageId: page.id, spaceId: 'me', owner: 'user', url })
    this.changed(this.me)
  }

  private remove(space: Space, pageId: string): void {
    if (space.pages.delete(pageId)) this.changed(space)
  }

  private onState(pageId: string, { error, ...patch }: PagePatch): void {
    const space = this.spaceOf(pageId)
    const page = space?.pages.get(pageId)
    if (!space || !page) return
    const next: BrowserPage = { ...page, ...patch }
    if (error) next.error = error
    else if (error === null) delete next.error
    space.pages.set(pageId, next)
    this.changed(space)
  }

  private onPopup(openerId: string, raw: string, background: boolean): string | undefined {
    const space = this.spaceOf(openerId)
    if (!space) return undefined
    try {
      // blob은 연 페이지가 만든 문서다(영수증·PDF). 내용은 그 사이트의 것이라 그대로 연다.
      const url = /^blob:https?:/.test(raw) ? raw : this.address(raw || 'about:blank')
      this.checkLimit(space)
      return this.add(space, { url, loading: true, openerId, ...(background ? { background: true } : {}) }).id
    } catch {
      return undefined
    }
  }

  private changed(space: Space): void {
    if (space.owner !== 'user' || this.closing) return
    const urls = [...space.pages.values()].map((p) => p.url).filter((u) => /^https?:/.test(u))
    const text = JSON.stringify(urls)
    if (text !== this.saved) {
      this.saved = text
      this.opts.store.setSetting(TABS_KEY, urls)
    }
    this.emit('pages', this.snapshot())
  }
}
