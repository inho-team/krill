// 브라우저 페이지를 WebContentsView로 띄운다. 공간·한도·주소 판단은 서버의 BrowserService가 한다.
import type { BrowserHost, BrowserHostEvents } from '@krill/server'
import { app, BrowserWindow, dialog, session, WebContentsView, type Session, type WebContents } from 'electron'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { freePath } from './downloads.js'

type Page = { id: string; spaceId: string; owner: 'user' | 'agent'; view: WebContentsView; placed: boolean }
export type Rect = { x: number; y: number; width: number; height: number }

/** 에이전트 페이지의 크기. 보이지 않는 창에서도 데스크톱 배치로 그린다. */
const AGENT_SIZE = { width: 1280, height: 800 }
/** 묻지 않고 허용하는 것. 사용자가 누른 동작에서만 쓸 수 있고 정보를 내주지 않는다. */
const SAFE_PERMISSIONS = new Set(['clipboard-sanitized-write', 'pointerLock'])
/** 사용자가 스스로 멈춘 이동(새 이동으로 바뀜 포함). 오류가 아니다. */
const ERR_ABORTED = -3

const PERMISSIONS: Record<string, [ko: string, en: string]> = {
  media: ['카메라 또는 마이크 사용', 'use your camera or microphone'],
  geolocation: ['현재 위치 확인', 'know your location'],
  notifications: ['알림 표시', 'show notifications'],
  'clipboard-read': ['클립보드 읽기', 'read your clipboard'],
  openExternal: ['다른 앱 열기', 'open another app'],
}

export type DesktopBrowserHost = BrowserHost & {
  /** 내 페이지를 krill 창의 자리에 놓는다. null이면 뗀다. */
  place(pageId: unknown, bounds: unknown): void
  /** 내 페이지의 지금 화면(data URL). 메뉴가 겹칠 때 대신 보여 준다. */
  capture(pageId: unknown): Promise<string>
  /** 놓은 페이지를 모두 뗀다. 페이지는 계속 산다. */
  detachAll(): void
  /** 초점이 있는 페이지를 새로고침한다. 없으면 false. */
  reloadFocused(): boolean
}

export function createBrowserHost(opts: {
  window: () => BrowserWindow | undefined
  /** 에이전트 공간의 다운로드를 받는 폴더. 공간을 닫을 때 지운다. */
  downloadsDir: string
  ko: () => boolean
}): DesktopBrowserHost {
  const pages = new Map<string, Page>()
  const sessions = new Map<string, Session>()
  let events: BrowserHostEvents | undefined
  let stage: BrowserWindow | undefined

  // 이전 실행이 비정상 종료로 남긴 에이전트 다운로드를 지운다.
  rmSync(opts.downloadsDir, { recursive: true, force: true })

  const pageOf = (wc: WebContents | null) =>
    wc ? [...pages.values()].find((p) => p.view.webContents === wc) : undefined
  const live = (pageId: string) => {
    const wc = pages.get(pageId)?.view.webContents
    return wc && !wc.isDestroyed() ? wc : undefined
  }
  /** krill 화면이 놓을 수 있는 것은 내 페이지뿐이다. */
  const mine = (pageId: unknown) => {
    const p = typeof pageId === 'string' ? pages.get(pageId) : undefined
    return p?.owner === 'user' && !p.view.webContents.isDestroyed() ? p : undefined
  }

  /** 에이전트 페이지를 붙이는 투명 창. 표시하지 않은 창에서는 화면 전송이 되지 않는다(0단계). */
  const agentStage = (): BrowserWindow => {
    if (stage && !stage.isDestroyed()) return stage
    stage = new BrowserWindow({
      ...AGENT_SIZE,
      show: false,
      frame: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      title: 'krill browser',
    })
    stage.setOpacity(0)
    stage.setIgnoreMouseEvents(true)
    stage.excludedFromShownWindowsMenu = true
    if (process.platform === 'darwin') stage.setHiddenInMissionControl(true)
    stage.showInactive()
    return stage
  }

  const detach = (p: Page) => {
    if (!p.placed) return
    p.placed = false
    const w = opts.window()
    if (w && !w.isDestroyed()) w.contentView.removeChildView(p.view)
  }

  /** 목록에서 빼고 자리를 치운다. 에이전트 페이지가 없으면 투명 창도 닫는다. */
  const forget = (p: Page) => {
    if (!pages.delete(p.id)) return
    detach(p)
    if (p.owner !== 'agent' || !stage || stage.isDestroyed()) return
    stage.contentView.removeChildView(p.view)
    if ([...pages.values()].some((x) => x.owner === 'agent')) return
    stage.destroy()
    stage = undefined
  }

  /** 내 탭의 권한은 보이는 동안에만 묻고, 끌 때까지 사이트마다 기억한다. */
  const answers = new Map<string, boolean>()
  const origin = (url: string) => URL.parse(url)?.origin ?? ''
  const ask = async (p: Page, permission: string, from: string): Promise<boolean> => {
    const w = opts.window()
    const label = PERMISSIONS[permission]
    if (!label || !w || !p.placed || from === '' || from === 'null') return false
    const key = `${from} ${permission}`
    const known = answers.get(key)
    if (known !== undefined) return known
    const ko = opts.ko()
    const { response } = await dialog.showMessageBox(w, {
      type: 'question',
      message: ko ? `${from}에서 권한을 요청했어요` : `${from} wants permission`,
      detail: ko ? label[0] : `To ${label[1]}`,
      buttons: ko ? ['허용', '거절'] : ['Allow', 'Deny'],
      defaultId: 1,
      cancelId: 1,
    })
    answers.set(key, response === 0)
    return response === 0
  }

  const sessionOf = (spaceId: string, owner: Page['owner']): Session => {
    const known = sessions.get(spaceId)
    if (known) return known
    // `persist:`가 없으면 메모리에만 둔다. 내 로그인의 저장 방식은 아직 정하지 않았다(설계 7.4절).
    const ses = session.fromPartition(`krill-browser-${spaceId}`)
    sessions.set(spaceId, ses)
    // Chrome처럼 꾸미지 않고 앱 이름만 뺀다.
    ses.setUserAgent(ses.getUserAgent().replace(` ${app.getName()}/${app.getVersion()}`, ''))
    ses.webRequest.onBeforeRequest((d, done) => done({ cancel: !events?.allows(d.url) }))
    ses.setPermissionRequestHandler((wc, permission, done, details) => {
      const p = pageOf(wc)
      if (p?.owner !== 'user') return done(false)
      if (SAFE_PERMISSIONS.has(permission)) return done(true)
      void ask(p, permission, origin(details.requestingUrl)).then(done, () => done(false))
    })
    ses.setPermissionCheckHandler(
      (_wc, permission, from) =>
        owner === 'user' && (SAFE_PERMISSIONS.has(permission) || answers.get(`${origin(from)} ${permission}`) === true),
    )
    const taken = new Set<string>()
    ses.on('will-download', (_e, item) => {
      const dir = owner === 'user' ? app.getPath('downloads') : join(opts.downloadsDir, spaceId)
      mkdirSync(dir, { recursive: true })
      const path = freePath(dir, item.getFilename(), taken)
      taken.add(path)
      item.setSavePath(path)
      item.once('done', (_d, state) => {
        taken.delete(path)
        if (state === 'completed' && owner === 'user') app.dock?.downloadFinished(path)
      })
    })
    return ses
  }

  const add = (p: Omit<Page, 'view' | 'placed'>, webContents?: WebContents): Page => {
    const view = new WebContentsView({
      ...(webContents ? { webContents } : {}),
      webPreferences: {
        session: sessionOf(p.spaceId, p.owner),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // 뒤에서 열리거나 옮겨 가는 페이지가 내 입력 초점을 가져가지 않게 한다.
        focusOnNavigation: false,
        ...(p.owner === 'agent' ? { backgroundThrottling: false, disableDialogs: true } : {}),
      },
    })
    view.setBackgroundColor('#ffffff')
    // 시안 4.3절의 페이지 영역 모서리.
    if (p.owner === 'user') view.setBorderRadius(8)
    const page: Page = { ...p, view, placed: false }
    pages.set(p.id, page)
    if (p.owner === 'agent') {
      view.setBounds({ x: 0, y: 0, ...AGENT_SIZE })
      agentStage().contentView.addChildView(view)
    }
    watch(page)
    return page
  }

  const watch = (p: Page) => {
    const wc = p.view.webContents
    const report = () => {
      if (wc.isDestroyed()) return
      events?.state(p.id, {
        url: wc.getURL() || 'about:blank',
        // 제목이 없는 빈 페이지는 주소를 제목으로 준다.
        title: wc.getTitle() === 'about:blank' ? '' : wc.getTitle(),
        canGoBack: wc.navigationHistory.canGoBack(),
      })
    }
    wc.on('did-start-loading', () => events?.state(p.id, { loading: true }))
    wc.on('did-stop-loading', () => events?.state(p.id, { loading: false }))
    wc.on('did-start-navigation', (d) => {
      if (d.isMainFrame && !d.isSameDocument) events?.state(p.id, { error: null })
    })
    wc.on('did-navigate', report)
    wc.on('did-navigate-in-page', (_e, _url, isMain) => isMain && report())
    wc.on('page-title-updated', report)
    wc.on('did-fail-load', (_e, code, text, url, isMain) => {
      if (!isMain || code === ERR_ABORTED) return
      events?.state(p.id, { url, title: '', error: { code, text }, canGoBack: wc.navigationHistory.canGoBack() })
    })
    wc.on('render-process-gone', (_e, d) => {
      if (d.reason !== 'clean-exit')
        events?.state(p.id, { loading: false, error: { code: d.exitCode, text: `renderer ${d.reason}` } })
    })
    // 떠나기를 막는 페이지: 내 탭은 묻고, 에이전트 페이지는 그냥 떠난다.
    wc.on('will-prevent-unload', (e) => {
      const w = opts.window()
      if (p.owner === 'agent' || !w || !p.placed) return e.preventDefault()
      const ko = opts.ko()
      const stay = dialog.showMessageBoxSync(w, {
        type: 'question',
        message: ko
          ? '이 페이지를 나갈까요? 저장하지 않은 내용이 사라질 수 있어요.'
          : 'Leave this page? Unsaved changes may be lost.',
        buttons: ko ? ['나가기', '머무르기'] : ['Leave', 'Stay'],
        defaultId: 1,
        cancelId: 1,
      })
      if (stay === 0) e.preventDefault()
    })
    wc.on('destroyed', () => {
      if (!pages.has(p.id)) return
      forget(p)
      events?.closed(p.id)
    })
    wc.setWindowOpenHandler(({ url, disposition }) => {
      const id = events?.popup(p.id, url, disposition === 'background-tab')
      if (!id) return { action: 'deny' }
      return {
        action: 'allow',
        // Electron이 만든 webContents를 그대로 써야 opener가 이어진다(로그인 팝업).
        createWindow: (o) => {
          const made = (o as { webContents?: WebContents }).webContents
          const child = add({ id, spaceId: p.spaceId, owner: p.owner }, made)
          if (!made) void child.view.webContents.loadURL(url || 'about:blank').catch(() => {})
          return child.view.webContents
        },
      }
    })
  }

  return {
    bind: (e) => {
      events = e
    },
    open: ({ pageId, spaceId, owner, url }) => {
      const p = add({ id: pageId, spaceId, owner })
      // 실패는 did-fail-load로 알린다.
      void p.view.webContents.loadURL(url).catch(() => {})
    },
    navigate: (pageId, url) => {
      const wc = live(pageId)
      if (!wc) return
      void wc.loadURL(url).catch(() => {})
      if (pages.get(pageId)?.placed) wc.focus()
    },
    back: (pageId) => live(pageId)?.navigationHistory.goBack(),
    reload: (pageId) => live(pageId)?.reload(),
    close: (pageId) => {
      const p = pages.get(pageId)
      if (!p) return
      forget(p)
      if (!p.view.webContents.isDestroyed()) p.view.webContents.close()
    },
    dropSpace: async (spaceId) => {
      const ses = sessions.get(spaceId)
      sessions.delete(spaceId)
      rmSync(join(opts.downloadsDir, spaceId), { recursive: true, force: true })
      if (ses) await Promise.all([ses.clearStorageData(), ses.clearCache()])
    },
    place: (pageId, bounds) => {
      const p = mine(pageId)
      const w = opts.window()
      if (!p) return
      if (bounds === null) return detach(p)
      const b = bounds as Partial<Rect> | undefined
      const n = [b?.x, b?.y, b?.width, b?.height]
      if (!w || w.isDestroyed() || !n.every((v): v is number => Number.isFinite(v))) return
      const zoom = w.webContents.getZoomFactor()
      const [x, y, width, height] = n.map((v) => Math.round(v * zoom)) as [number, number, number, number]
      if (width < 1 || height < 1) return detach(p)
      p.view.setBounds({ x, y, width, height })
      if (p.placed) return
      // 한 번에 한 페이지만 보인다.
      for (const other of pages.values()) detach(other)
      p.placed = true
      w.contentView.addChildView(p.view)
    },
    capture: async (pageId) => {
      const p = mine(pageId)
      if (!p) return ''
      const image = await p.view.webContents.capturePage().catch(() => undefined)
      return image && !image.isEmpty() ? `data:image/jpeg;base64,${image.toJPEG(85).toString('base64')}` : ''
    },
    detachAll: () => {
      for (const p of pages.values()) detach(p)
    },
    reloadFocused: () => {
      const p = [...pages.values()].find(
        (x) => x.placed && !x.view.webContents.isDestroyed() && x.view.webContents.isFocused(),
      )
      p?.view.webContents.reload()
      return !!p
    },
  }
}
