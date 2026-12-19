// 브라우저 페이지를 WebContentsView로 띄운다. 공간·한도·주소 판단은 서버의 BrowserService가 한다.
import { BROWSER_AGENT_SIZE } from '@krill/protocol'
import type { BrowserHost, BrowserHostEvents } from '@krill/server'
import {
  app,
  BrowserWindow,
  dialog,
  session,
  WebContentsView,
  type DownloadItem,
  type Session,
  type WebContents,
} from 'electron'
import { execFile } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { freePath } from './downloads.js'

type Page = {
  id: string
  spaceId: string
  owner: 'user' | 'agent'
  view: WebContentsView
  placed: boolean
  /** 주소 줄에서 옮긴 뒤 아직 놓이지 않았으면, 놓일 때 초점을 준다. */
  wantsFocus?: boolean
  /** 에이전트 페이지가 CDP 명령을 받을 수 있게 되는 때. */
  ready?: Promise<void>
  /** 사용자가 마지막으로 누른 시각과, 그 누름으로 새 창을 열었는지. */
  input: { at: number; popup: boolean }
}
export type Rect = { x: number; y: number; width: number; height: number }

/** 묻지 않고 허용하는 것. 사용자가 누른 동작에서만 쓸 수 있고 정보를 내주지 않는다. */
const SAFE_PERMISSIONS = new Set(['clipboard-sanitized-write', 'pointerLock'])
/** 사용자가 스스로 멈춘 이동(새 이동으로 바뀜 포함). 오류가 아니다. */
const ERR_ABORTED = -3

/** 누른 뒤 이 시간 안에만 새 창과 다른 앱을 열 수 있다. 로그인 팝업은 서버 답을 기다렸다 열기도 한다. */
const GESTURE_MS = 5000

const PERMISSIONS: Record<string, [ko: string, en: string]> = {
  camera: ['카메라 사용', 'use your camera'],
  microphone: ['마이크 사용', 'use your microphone'],
  geolocation: ['현재 위치 확인', 'know your location'],
  notifications: ['알림 표시', 'show notifications'],
  'clipboard-read': ['클립보드 읽기', 'read your clipboard'],
}

/** 요청한 장치(video·audio)를 우리 이름으로. 모르는 것이 섞이면 그대로 두어 거절되게 한다. */
const mediaKinds = (types: readonly string[] | undefined) =>
  (types ?? []).map((t) => (t === 'video' ? 'camera' : t === 'audio' ? 'microphone' : t))

/** 인터넷에서 받았다는 표시. 있어야 받은 앱을 열 때 macOS가 검사한다. Electron은 스스로 남기지 않는다. */
function markDownloaded(path: string): void {
  if (process.platform !== 'darwin') return
  const value = `0081;${Math.floor(Date.now() / 1000).toString(16)};krill;`
  execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', value, path], (e) => {
    if (e) console.error('[krill] 받은 파일에 격리 표시를 남기지 못했다')
  })
}

export type DesktopBrowserHost = BrowserHost & {
  /** 내 페이지를 krill 창의 자리에 놓는다. null이면 뗀다. */
  place(pageId: unknown, bounds: unknown): void
  /** 페이지의 지금 화면(data URL). 메뉴가 겹친 내 페이지와, 보기만 하는 에이전트 페이지에 쓴다. */
  capture(pageId: unknown): Promise<string>
  /** 놓은 페이지를 모두 뗀다. 페이지는 계속 산다. */
  detachAll(): void
}

export function createBrowserHost(opts: {
  window: () => BrowserWindow | undefined
  /** 에이전트 공간의 다운로드를 받는 폴더. 공간을 닫을 때 지운다. */
  downloadsDir: string
  ko: () => boolean
}): DesktopBrowserHost {
  const pages = new Map<string, Page>()
  const sessions = new Map<string, { ses: Session; items: Set<DownloadItem> }>()
  let events: BrowserHostEvents | undefined
  let stage: BrowserWindow | undefined

  // Electron은 정하지 않으면 첫 인증서를 자동으로 낸다. 어느 페이지에도 내 인증서를 내지 않는다.
  app.on('select-client-certificate', (e, wc, _url, _list, done) => {
    if (!pageOf(wc)) return
    e.preventDefault()
    done()
  })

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
      ...BROWSER_AGENT_SIZE,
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

  const origin = (url: string) => URL.parse(url)?.origin ?? ''
  const recent = (p: Page) => Date.now() - p.input.at < GESTURE_MS

  const askUser = async (from: string, ko: string, en: string): Promise<boolean> => {
    const w = opts.window()
    if (!w) return false
    const isKo = opts.ko()
    const { response } = await dialog.showMessageBox(w, {
      type: 'question',
      message: isKo ? `${from}에서 권한을 요청했어요` : `${from} wants permission`,
      detail: isKo ? ko : `To ${en}`,
      buttons: isKo ? ['허용', '거절'] : ['Allow', 'Deny'],
      defaultId: 1,
      cancelId: 1,
    })
    return response === 0
  }

  /** 내 탭의 권한은 보이는 동안에만 묻고, 끌 때까지 사이트와 종류마다 기억한다. */
  const answers = new Map<string, boolean>()
  const asking = new Map<string, Promise<boolean>>()
  const ask = async (p: Page, kinds: string[], from: string): Promise<boolean> => {
    if (kinds.length === 0 || !p.placed || from === '' || from === 'null') return false
    if (kinds.some((k) => !PERMISSIONS[k] || answers.get(`${from} ${k}`) === false)) return false
    const open = kinds.filter((k) => !answers.has(`${from} ${k}`))
    if (open.length === 0) return true
    // 같은 질문이 겹치면 먼저 띄운 답을 함께 쓴다.
    const key = `${from} ${open.join('+')}`
    let pending = asking.get(key)
    if (!pending) {
      const names = open.map((k) => PERMISSIONS[k]!)
      pending = askUser(from, names.map((n) => n[0]).join(', '), names.map((n) => n[1]).join(' and '))
        .then((ok) => {
          for (const k of open) answers.set(`${from} ${k}`, ok)
          return ok
        })
        .finally(() => asking.delete(key))
      asking.set(key, pending)
    }
    return pending
  }

  /** 다른 앱 열기는 앱마다 다르므로 기억하지 않는다. 사용자가 누른 뒤에만, 한 번에 하나만 묻는다. */
  let askingApp = false
  const askApp = async (p: Page, from: string, target: string | undefined): Promise<boolean> => {
    const scheme = target && URL.parse(target)?.protocol
    if (!scheme || askingApp || !p.placed || !recent(p)) return false
    askingApp = true
    try {
      return await askUser(from, `다른 앱 열기(${scheme})`, `open another app (${scheme})`)
    } finally {
      askingApp = false
    }
  }

  const sessionOf = (spaceId: string, owner: Page['owner']): Session => {
    const known = sessions.get(spaceId)
    if (known) return known.ses
    // `persist:`가 없으면 메모리에만 둔다. 내 로그인의 저장 방식은 아직 정하지 않았다(설계 7.4절).
    const ses = session.fromPartition(`krill-browser-${spaceId}`)
    const items = new Set<DownloadItem>()
    sessions.set(spaceId, { ses, items })
    // Chrome처럼 꾸미지 않고 앱 이름만 뺀다.
    ses.setUserAgent(ses.getUserAgent().replace(` ${app.getName()}/${app.getVersion()}`, ''))
    ses.webRequest.onBeforeRequest((d, done) => done({ cancel: !events?.allows(d.url) }))
    ses.setPermissionRequestHandler((wc, permission, done, details) => {
      const p = pageOf(wc)
      if (p?.owner !== 'user') return done(false)
      if (SAFE_PERMISSIONS.has(permission)) return done(true)
      const from = origin(details.requestingUrl)
      const answer =
        permission === 'openExternal'
          ? askApp(p, from, (details as Electron.OpenExternalPermissionRequest).externalURL)
          : permission === 'media'
            ? ask(p, mediaKinds((details as Electron.MediaAccessPermissionRequest).mediaTypes), from)
            : ask(p, [permission], from)
      void answer.then(done, () => done(false))
    })
    ses.setPermissionCheckHandler((_wc, permission, from, details) => {
      if (owner !== 'user') return false
      if (SAFE_PERMISSIONS.has(permission)) return true
      const kinds = permission === 'media' ? mediaKinds(details.mediaType ? [details.mediaType] : []) : [permission]
      return kinds.some((k) => answers.get(`${origin(from)} ${k}`) === true)
    })
    const taken = new Set<string>()
    ses.on('will-download', (_e, item) => {
      const dir = owner === 'user' ? app.getPath('downloads') : join(opts.downloadsDir, spaceId)
      mkdirSync(dir, { recursive: true })
      const path = freePath(dir, item.getFilename(), taken)
      taken.add(path)
      item.setSavePath(path)
      items.add(item)
      item.once('done', (_d, state) => {
        items.delete(item)
        taken.delete(path)
        if (state !== 'completed') return
        markDownloaded(path)
        if (owner === 'user') app.dock?.downloadFinished(path)
      })
    })
    return ses
  }

  const add = (p: Pick<Page, 'id' | 'spaceId' | 'owner'>, webContents?: WebContents): Page => {
    const view = new WebContentsView({
      ...(webContents ? { webContents } : {}),
      webPreferences: {
        session: sessionOf(p.spaceId, p.owner),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // 뒤에서 열리거나 옮겨 가는 페이지가 내 입력 초점을 가져가지 않게 한다.
        focusOnNavigation: false,
        ...(p.owner === 'agent' ? { backgroundThrottling: false } : { safeDialogs: true }),
      },
    })
    view.setBackgroundColor('#ffffff')
    // 시안 4.3절의 페이지 영역 모서리.
    if (p.owner === 'user') view.setBorderRadius(8)
    const page: Page = { ...p, view, placed: false, input: { at: 0, popup: false } }
    pages.set(p.id, page)
    if (p.owner === 'agent') {
      // 경고 창은 사용자 화면에 띄우지 않고 CDP로 답한다. 빼지 않으면 Electron이 창을 연다.
      view.webContents.removeAllListeners('-run-dialog')
      view.webContents.debugger.attach('1.3')
      // 보이지 않는 페이지의 소리가 사용자에게 들리지 않게 한다.
      view.webContents.setAudioMuted(true)
      view.setBounds({ x: 0, y: 0, ...BROWSER_AGENT_SIZE })
      agentStage().contentView.addChildView(view)
    }
    watch(page)
    return page
  }

  const watch = (p: Page) => {
    const wc = p.view.webContents
    const onInput = (type: string) => {
      if (type === 'mouseDown' || type === 'keyDown' || type === 'rawKeyDown')
        p.input = { at: Date.now(), popup: false }
    }
    wc.on('before-mouse-event', (_e, m) => onInput(m.type))
    wc.on('before-input-event', (_e, k) => onInput(k.type))
    // 열지 못한 주소를 멈출 때의 주소로 덮지 않게 한다.
    let failed = false
    const report = () => {
      if (wc.isDestroyed() || failed) return
      events?.state(p.id, {
        url: wc.getURL() || 'about:blank',
        // 제목이 없는 빈 페이지는 주소를 제목으로 준다.
        title: wc.getTitle() === 'about:blank' ? '' : wc.getTitle(),
        canGoBack: wc.navigationHistory.canGoBack(),
      })
    }
    wc.on('did-start-loading', () => events?.state(p.id, { loading: true }))
    // 다운로드나 취소로 끝난 이동이면 원래 주소로 되돌린다. 앞의 읽기가 끝난 알림은 새 이동을 시작한
    // 뒤에도 오므로, 잠깐 뒤에 정말 멈췄는지 보고 알린다.
    wc.on('did-stop-loading', () => {
      setTimeout(() => {
        if (wc.isDestroyed() || wc.isLoading()) return
        events?.state(p.id, { loading: false })
        report()
      }, 30)
    })
    wc.on('did-start-navigation', (d) => {
      if (!d.isMainFrame || d.isSameDocument) return
      failed = false
      events?.state(p.id, { error: null })
    })
    wc.on('did-navigate', report)
    wc.on('did-navigate-in-page', (_e, _url, isMain) => isMain && report())
    wc.on('page-title-updated', (_e, title) => events?.state(p.id, { title: title === 'about:blank' ? '' : title }))
    wc.on('did-fail-load', (_e, code, text, url, isMain) => {
      if (!isMain || code === ERR_ABORTED) return
      failed = true
      events?.state(p.id, { url, title: '', error: { code, text }, canGoBack: wc.navigationHistory.canGoBack() })
    })
    wc.on('render-process-gone', (_e, d) => {
      // 멈춘 에이전트 페이지는 닫아, 기다리던 동작이 바로 실패하게 한다.
      if (p.owner === 'agent' && d.reason !== 'clean-exit') {
        forget(p)
        wc.close()
        events?.closed(p.id)
      } else if (d.reason !== 'clean-exit')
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
      // 내 탭에서는 누른 뒤에만, 한 번 누르면 하나만 연다. 광고가 탭을 채우지 못하게 한다.
      if (p.owner === 'user') {
        if (!recent(p) || p.input.popup) return { action: 'deny' }
        p.input.popup = true
      }
      const id = events?.popup(p.id, url, disposition === 'background-tab')
      if (!id) return { action: 'deny' }
      return {
        action: 'allow',
        // 기본값은 연 탭을 닫을 때 새 창도 닫는다. 일반 브라우저처럼 남긴다.
        outlivesOpener: true,
        // Electron이 만든 webContents를 그대로 써야 opener가 이어진다(로그인 팝업).
        createWindow: (o) => {
          const made = (o as { webContents?: WebContents }).webContents
          const child = add({ id, spaceId: p.spaceId, owner: p.owner }, made)
          if (!made) void child.view.webContents.loadURL(url || 'about:blank').catch(() => {})
          if (p.owner === 'agent') events?.opened(id)
          return child.view.webContents
        },
      }
    })
  }

  return {
    bind: (e) => {
      events = e
      // 이전 실행이 비정상 종료로 남긴 에이전트 다운로드를 지운다. 두 번째로 켠 앱은 건드리지 않는다.
      if (app.hasSingleInstanceLock()) rmSync(opts.downloadsDir, { recursive: true, force: true })
    },
    open: ({ pageId, spaceId, owner, url }) => {
      const p = add({ id: pageId, spaceId, owner })
      // 빈 새 탭은 읽지 않는다. 늦게 끝난 about:blank가 바로 적은 주소를 덮고, 뒤로 가기에도 남는다.
      if (owner === 'user' && url === 'about:blank') return events?.state(pageId, { loading: false })
      // 실패는 did-fail-load로 알린다.
      const loading = p.view.webContents.loadURL(url).catch(() => {})
      // 아무 문서도 열지 않은 페이지는 CDP 명령에 답하지 않는다(2단계 시험).
      if (owner === 'agent') p.ready = loading
    },
    navigate: (pageId, url) => {
      const wc = live(pageId)
      if (!wc) return
      void wc.loadURL(url).catch(() => {})
      const p = pages.get(pageId)
      if (p?.placed) wc.focus()
      else if (p) p.wantsFocus = true
    },
    back: (pageId) => live(pageId)?.navigationHistory.goBack(),
    reload: (pageId) => live(pageId)?.reload(),
    close: (pageId) => {
      const p = pages.get(pageId)
      if (!p) return
      forget(p)
      if (!p.view.webContents.isDestroyed()) p.view.webContents.close()
    },
    cdp: async (pageId) => {
      const p = pages.get(pageId)
      if (p?.owner !== 'agent') throw new Error(`에이전트 페이지가 아니다: ${pageId}`)
      await p.ready
      const { debugger: dbg } = p.view.webContents
      return {
        send: (method, params = {}, sessionId) => dbg.sendCommand(method, params, sessionId),
        on: (listener) => {
          const on = (_e: unknown, method: string, params: unknown, sessionId: string) =>
            listener(method, params, sessionId || undefined)
          dbg.on('message', on)
          return () => void dbg.off('message', on)
        },
      }
    },
    dropSpace: async (spaceId) => {
      const known = sessions.get(spaceId)
      sessions.delete(spaceId)
      for (const item of known?.items ?? []) item.cancel()
      rmSync(join(opts.downloadsDir, spaceId), { recursive: true, force: true })
      if (known) await Promise.all([known.ses.clearStorageData(), known.ses.clearCache()])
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
      if (p.wantsFocus) p.view.webContents.focus()
      p.wantsFocus = false
    },
    capture: async (pageId) => {
      const p = typeof pageId === 'string' ? pages.get(pageId) : undefined
      if (!p || p.view.webContents.isDestroyed()) return ''
      const image = await p.view.webContents.capturePage().catch(() => undefined)
      return image && !image.isEmpty() ? `data:image/jpeg;base64,${image.toJPEG(85).toString('base64')}` : ''
    },
    detachAll: () => {
      for (const p of pages.values()) detach(p)
    },
  }
}
