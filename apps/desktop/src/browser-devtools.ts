// Docks developer tools inside the browser pane. Ported from browser-guest-devtools-dock.ts in orca (MIT) (source: packages/orca-client/NOTICE.md).
import { WebContentsView, type BrowserWindow, type WebContents } from 'electron'

type Dock = { page: WebContents; view: WebContentsView; window?: BrowserWindow; off(): void }
type Rect = { x: number; y: number; width: number; height: number }

/** One per page. The screen reports the bounds, and it is attached to the window only while they are reported. */
export function createDevToolsDocks(opts: {
  /** Docked tools were opened or closed. */
  changed: (pageId: string, open: boolean) => void
  /** A key pressed while the tools have focus. Return true to keep it from the tools. */
  key: (pageId: string, k: Electron.Input) => boolean
}) {
  const docks = new Map<string, Dock>()
  /** Ones being detached. Electron does not open new tools until the old ones are detached. */
  const releases = new Map<string, Promise<void>>()

  /** Pages with a separate tools window. isDevToolsOpened() is false while opening, so it is tracked here. */
  const windows = new WeakSet<WebContents>()

  // Each time the tools open they need a new view that has never loaded anything.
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
    // With closeDevTools(), a view we supplied stays attached and frozen. It detaches only when the view is destroyed.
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
    // If there is a separate window, Electron does not use the view it was given.
    if (windows.has(page)) {
      const shut = new Promise((r) => page.once('devtools-closed', () => setImmediate(r)))
      page.closeDevTools()
      await shut
      if (page.isDestroyed() || docks.has(pageId)) return
    }
    let phase: 'live' | 'crashed' | 'again' = 'live'
    const crashed = () => void (phase = 'crashed')
    // If the page crashes, the tools detach too and do not come back. When the page returns, open them again in the same place.
    const ready = () => {
      const d = docks.get(pageId)
      if (phase !== 'crashed' || !d) return
      phase = 'again'
      const at = d.window
      destroy(d)
      if (at) d.window = at
    }
    // Closed with the tools' close button, or the view is gone.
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
    /** Opens in a separate window. */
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
    /** When the page is destroyed. */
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

/** When the view is gone, Electron detaches the tools and reports devtools-closed. */
function whenReleased(page: WebContents, view: WebContentsView): Promise<void> {
  const host = view.webContents as WebContents | undefined
  if (!host || host.isDestroyed() || page.isDestroyed()) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      if (!page.isDestroyed()) {
        page.off('devtools-closed', done)
        page.off('destroyed', done)
      }
      // Allow reopening after the remaining cleanup is done.
      setImmediate(resolve)
    }
    page.once('devtools-closed', done)
    page.once('destroyed', done)
    host.once('destroyed', done)
  })
}
