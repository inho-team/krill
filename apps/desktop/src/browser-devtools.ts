// 개발자 도구를 브라우저 칸 안에 붙인다. orca(MIT)의 browser-guest-devtools-dock.ts를 옮겼다(출처: packages/orca-client/NOTICE.md).
import { WebContentsView, type BrowserWindow, type WebContents } from 'electron'

type Dock = { page: WebContents; view: WebContentsView; window?: BrowserWindow; off(): void }
type Rect = { x: number; y: number; width: number; height: number }

/** 페이지마다 하나. 자리는 화면이 알려 주고, 알려 줄 때만 창에 붙는다. */
export function createDevToolsDocks(opts: {
  /** 붙인 도구가 열리거나 닫혔다. */
  changed: (pageId: string, open: boolean) => void
  /** 도구에 초점이 있을 때 누른 키. 참을 주면 도구가 받지 않는다. */
  key: (pageId: string, k: Electron.Input) => boolean
}) {
  const docks = new Map<string, Dock>()
  /** 떼는 중인 것. Electron은 옛 도구가 떨어지기 전에는 새로 열지 않는다. */
  const releases = new Map<string, Promise<void>>()

  /** 따로 연 창이 있는 페이지. 여는 중에는 isDevToolsOpened()가 거짓이라 직접 적어 둔다. */
  const windows = new WeakSet<WebContents>()

  // 도구를 열 때마다 아무것도 연 적이 없는 새 화면이 있어야 한다.
  const make = (pageId: string, page: WebContents) => {
    const view = new WebContentsView()
    view.webContents.on('before-input-event', (e, k) => opts.key(pageId, k) && e.preventDefault())
    page.setDevToolsWebContents(view.webContents)
    page.openDevTools()
    return view
  }
  const unplace = (d: Dock) => {
    if (d.window && !d.window.isDestroyed()) d.window.contentView.removeChildView(d.view)
    delete d.window
  }
  const destroy = (d: Dock) => {
    unplace(d)
    // closeDevTools()로는 직접 준 화면이 멈춘 채 붙어 있다. 화면을 없애야 떨어진다.
    const host = d.view.webContents as WebContents | undefined
    if (host && !host.isDestroyed()) host.close()
  }

  const close = (pageId: string): Promise<void> => {
    const d = docks.get(pageId)
    if (!d) return releases.get(pageId) ?? Promise.resolve()
    docks.delete(pageId)
    d.off()
    const released = whenReleased(d.page, d.view)
    releases.set(pageId, released)
    void released.then(() => releases.get(pageId) === released && releases.delete(pageId))
    destroy(d)
    opts.changed(pageId, false)
    return released
  }

  const open = async (pageId: string, page: WebContents): Promise<void> => {
    await releases.get(pageId)
    if (page.isDestroyed() || docks.has(pageId)) return
    // 따로 연 창이 있으면 Electron이 준 화면을 쓰지 않는다.
    if (windows.has(page)) {
      const shut = new Promise((r) => page.once('devtools-closed', () => setImmediate(r)))
      page.closeDevTools()
      await shut
      if (page.isDestroyed() || docks.has(pageId)) return
    }
    let phase: 'live' | 'crashed' | 'again' = 'live'
    const crashed = () => void (phase = 'crashed')
    // 페이지가 죽으면 도구도 떨어져 돌아오지 않는다. 페이지가 돌아오면 같은 자리에 새로 띄운다.
    const ready = () => {
      const d = docks.get(pageId)
      if (phase !== 'crashed' || !d) return
      phase = 'again'
      const at = d.window
      destroy(d)
      if (at) d.window = at
    }
    // 도구의 닫기 단추로 닫거나 화면이 없어졌다.
    const closed = () => {
      const d = docks.get(pageId)
      if (!d || phase !== 'again') return void close(pageId)
      phase = 'live'
      const bounds = d.view.getBounds()
      d.view = make(pageId, page)
      d.view.setBounds(bounds)
      if (d.window && !d.window.isDestroyed()) d.window.contentView.addChildView(d.view)
    }
    page.on('render-process-gone', crashed)
    page.on('dom-ready', ready)
    page.on('devtools-closed', closed)
    docks.set(pageId, {
      page,
      view: make(pageId, page),
      off: () => {
        if (page.isDestroyed()) return
        page.off('render-process-gone', crashed)
        page.off('dom-ready', ready)
        page.off('devtools-closed', closed)
      },
    })
    opts.changed(pageId, true)
  }

  return {
    isOpen: (pageId: string, page: WebContents) => docks.has(pageId) || windows.has(page),
    open,
    /** 따로 창으로 연다. */
    detach: async (pageId: string, page: WebContents): Promise<void> => {
      await close(pageId)
      if (page.isDestroyed() || windows.has(page)) return
      windows.add(page)
      page.once('devtools-closed', () => windows.delete(page))
      page.openDevTools({ mode: 'detach' })
    },
    close: (pageId: string, page: WebContents) => {
      if (windows.has(page)) page.closeDevTools()
      return close(pageId)
    },
    /** 페이지를 없앨 때. */
    drop: close,
    place: (pageId: string, window: BrowserWindow, bounds: Rect | null) => {
      const d = docks.get(pageId)
      if (!d) return
      if (!bounds) return unplace(d)
      d.view.setBounds(bounds)
      if (d.window === window) return
      unplace(d)
      d.window = window
      window.contentView.addChildView(d.view)
    },
    view: (pageId: string) => docks.get(pageId)?.view.webContents,
    unplaceAll: () => {
      for (const d of docks.values()) unplace(d)
    },
  }
}

/** Electron은 화면이 없어지면 도구를 떼고 devtools-closed로 알린다. */
function whenReleased(page: WebContents, view: WebContentsView): Promise<void> {
  const host = view.webContents as WebContents | undefined
  if (!host || host.isDestroyed() || page.isDestroyed()) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      if (!page.isDestroyed()) {
        page.off('devtools-closed', done)
        page.off('destroyed', done)
      }
      // 남은 정리가 끝난 뒤에 다시 열게 한다.
      setImmediate(resolve)
    }
    page.once('devtools-closed', done)
    page.once('destroyed', done)
    host.once('destroyed', done)
  })
}
