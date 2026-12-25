import { bindTabSwitch } from './tab-switch.js'
// 브라우저 페이지를 WebContentsView로 띄운다. 공간·한도·주소 판단은 서버의 BrowserService가 한다.
import {
  BROWSER_AGENT_SIZE,
  BROWSER_PERMISSIONS,
  DEFAULT_PROFILE,
  DOC_SCHEME,
  pageKey,
  type BrowserPermission,
  type BrowserAct,
  type BrowserDownload,
  type BrowserFound,
  type BrowserSearch,
  type PageAsk,
  type PasswordOffer,
  type PageKey,
  DEVICE_UNREACHABLE,
  isLoopbackHost,
} from '@pitter/protocol'
import {
  ROUTE_HEADER,
  type BrowserHost,
  type BrowserHostEvents,
  type RouteFailure,
  type RouteProxy,
} from '@pitter/server'
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  session,
  shell,
  webContents,
  WebContentsView,
  type DownloadItem,
  type Session,
  type WebContents,
  net,
} from 'electron'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { insertDictation } from './browser-dictation.js'
import { createDevToolsDocks } from './browser-devtools.js'
import { createExtensions } from './extensions/index.js'
import { BUSY_SCRIPT, dueToRest, memoryCritical, RECENT_AUDIO_MS } from './browser-rest.js'
import { FIT_WORLD, fitWidthScript } from './browser-fit.js'
import { baseAgent, headersFor, pageAgent, REWRITTEN, withoutApp } from './browser-identity.js'
import { applyEmulation, fitView, viewOf, type Emulation } from './browser-emulate.js'
import { belongs, copySite, entriesOf, READ_STORAGE, readCookies, writeCookies, writeStorage } from './browser-login.js'
import { extensionItems, pageMenu } from './browser-menu.js'
import { BROWSER_PROMPT } from './commands.js'
import { freePath } from './downloads.js'
import { createPasswords } from './passwords/index.js'
import type { Owner } from './passwords/owner.js'
import { isSecurityKey, mayUseKey, passkeyUrl, trackPasskeys, type Passkeys } from './passkeys/requests.js'
import { SWIPE_SHOW } from './swipe/channels.js'
import { trackSwipe } from './swipe/track.js'
import { createLoginStore, mergeStorage, type Cipher, type Login, type LoginStore } from './login-store.js'

type Page = {
  id: string
  spaceId: string
  owner: 'user' | 'agent'
  /** 쿠키와 로그인을 두는 곳. 에이전트는 공간마다, 나는 프로필마다 하나다. */
  jar: string
  view: WebContentsView
  placed: boolean
  /** 주소 줄에서 옮긴 뒤 아직 놓이지 않았으면, 놓일 때 초점을 준다. */
  wantsFocus?: boolean
  /** 저장한 로그인을 되살린 뒤에 열 주소. */
  next?: string
  /** 에이전트 페이지가 CDP 명령을 받을 수 있게 되는 때. */
  ready?: Promise<void>
  /** 주소를 열기 전에 먼저 띄운 빈 페이지에 있다. */
  blank?: true
  /** 사용자가 마지막으로 누른 시각과, 그 누름으로 새 창을 열었는지. */
  input: { at: number; popup: boolean }
  emulation: Emulation
  /** 화면이 알려 준 자리. 흉내 낸 화면은 이 안에서 가운데에 놓는다. */
  area?: Rect
  /** 영상 등을 창 전체로 보는 중. */
  full?: true
  /** 사이트의 너비 맞춤을 켰다. */
  fit?: true
  /** 답을 기다리는 창. 한 번에 하나다. 같은 로그인을 묻는 요청은 한 답을 함께 쓴다. */
  ask?: { view: PageAsk; key: string; answer: ((a: AskAnswer) => void)[] }
  /** 창을 물리친 뒤에는 사용자가 페이지를 다시 만질 때까지 띄우지 않는다. */
  quiet?: true
  /** 앞의 물음이 끝나기를 기다리는 물음들. */
  turns: (() => void)[]
  /** 문서가 바뀔 때마다 는다. */
  doc: number
  /** 마지막으로 휠로 확대를 바꾼 때. */
  wheel?: number
  /** 이어서 보지 않은 시간(분). 컴퓨터가 잠든 동안은 세지 않는다. */
  hidden: number
  /** 이 문서에 글을 적었거나, 이 문서가 보낸 양식의 답이거나, 카메라·마이크를 쓴다. 내리면 잃는다. */
  dirty?: true
  /** 지금 양식을 보내 옮겨 가는 중. */
  post?: true
  /** 소리가 마지막으로 멎은 때. */
  quietAt?: number
  /** 저장한 로그인의 목록을 닫는다. 내 탭에만 있다. */
  hideLogins?: () => void
  /** 패스키를 기다리는 요청. 미리보기에는 없다. */
  passkeys?: Passkeys
  /** 다른 기기의 localhost를 여는 프록시가 이 문서를 받지 못한 이유. */
  unrouted?: RouteFailure
  /** 마지막으로 막힌 인증서. */
  cert?: { host: string; fingerprint: string }
}
/** 기본 프로필의 쿠키를 두는 곳. 다른 프로필은 뒤에 id가 붙는다. */
const ME = 'me'
/** 워크트리 파일 미리보기. 밖과 끊긴 세션 하나를 함께 쓰고, 문서마다 출처가 달라 저장소는 나뉜다. */
const DOCS = 'docs'
/** 밖으로 나가지 않는 주소. 뒤의 둘은 크로미엄에 든 PDF 보기와 그 화면의 자원이다. */
const DOC_INSIDE =
  /^(data:|blob:|devtools:|chrome-extension:\/\/mhjfbmdgcfjbbpaeojofohoefgiehjai\/|chrome:\/\/(resources|theme)\/)/
/** 한 번에 넣는 받아쓴 글의 길이. */
const DICTATION_MAX = 20_000
/** via: localhost를 다른 기기에서 여는 페이지. 이 컴퓨터의 localhost와 쿠키가 섞이지 않게 기기마다 따로 둔다. */
const jarOf = (profile?: string, via?: string) =>
  `${ME}${profile ? `-${profile}` : ''}${via ? `${AT}${createHash('sha256').update(via).digest('hex').slice(0, 16)}` : ''}`
const AT = '-at-'
/** 기기를 뗀, 프로필의 쿠키를 두는 곳. */
const baseOf = (jar: string) => jar.split(AT)[0]!
const isMine = (jar: string) => jar === ME || jar.startsWith(`${ME}-`)
type AskAnswer = {
  ok: boolean
  text?: string | undefined
  user?: string | undefined
  password?: string | undefined
  always?: boolean | undefined
}
type NewAsk<T = PageAsk> = T extends unknown ? Omit<T, 'id'> : never
export type Rect = { x: number; y: number; width: number; height: number }

/** 묻지 않고 허용하는 것. 사용자가 누른 동작에서만 쓸 수 있고 정보를 내주지 않는다. */
const SAFE_PERMISSIONS = new Set([
  'clipboard-sanitized-write',
  'pointerLock',
  'fullscreen',
  // 다른 사이트에 든 창이 자기 쿠키를 쓰는 것(소셜 로그인)과, 저장한 것을 지우지 않게 하는 것. orca와 같다.
  'storage-access',
  'persistent-storage',
])
/** 사용자가 스스로 멈춘 이동(새 이동으로 바뀜 포함). 오류가 아니다. */
const ERR_ABORTED = -3

/** 누른 뒤 이 시간 안에만 새 창과 다른 앱을 열 수 있다. 로그인 팝업은 서버 답을 기다렸다 열기도 한다. */
const GESTURE_MS = 5000

/** 에이전트가 쓰는 동안 사용자에게 물을 권한. 알림처럼 그 밖의 것은 묻지 않고 거절한다. */
const AGENT_ASKS = new Set(['camera', 'microphone', 'geolocation', 'clipboard-read'])
const CLOSE_READ_MS = 300
/** 보안 키의 계정을 고르기를 기다리는 시간(orca와 같다). */
const ACCOUNT_MS = 60_000
/** 저장할 때 멈춘 탭이 다른 로그인까지 막지 않게 한다. */
const SAVE_READ_MS = 1000

/** 휠을 한 번 굴리면 여러 번 온다. 이 간격마다 한 단계만 바꾼다. */
const WHEEL_MS = 80
/** 사이트 아이콘. 크거나 늦으면 받지 않는다. */
const ICON_MAX = 256 * 1024
const ICON_MS = 5000
const ICONS_KEPT = 200

const isPermission = (k: string): k is BrowserPermission => (BROWSER_PERMISSIONS as readonly string[]).includes(k)
/** Electron이 다르게 부르는 이름. */
const SAME_AS: Record<string, BrowserPermission> = {
  midiSysex: 'midi',
  'local-network-access': 'local-network',
  'loopback-network': 'local-network',
}

/** 요청한 장치(video·audio)를 우리 이름으로. 모르는 것이 섞이면 그대로 두어 거절되게 한다. */
const mediaKinds = (types: readonly string[] | undefined) =>
  (types ?? []).map((t) => (t === 'video' ? 'camera' : t === 'audio' ? 'microphone' : t))

/** 인터넷에서 받았다는 표시. 있어야 받은 앱을 열 때 macOS가 검사한다. Electron은 스스로 남기지 않는다. */
function markDownloaded(path: string): void {
  if (process.platform !== 'darwin') return
  const value = `0081;${Math.floor(Date.now() / 1000).toString(16)};Pitter;`
  execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', value, path], (e) => {
    if (e) console.error('[pitter] 받은 파일에 격리 표시를 남기지 못했다')
  })
}

/** 고른 요소의 그림에 함께 담는 둘레(CSS px). */
const SHOT_PAD = 8
const isCopy = (k: Electron.Input) =>
  k.code === 'KeyC' &&
  !k.shift &&
  !k.alt &&
  (process.platform === 'darwin' ? k.meta && !k.control : k.control && !k.meta)
const NOTHING_TO_COPY = `(() => {
  const e = document.activeElement
  if (e && (e.isContentEditable || /^(INPUT|TEXTAREA|SELECT|CANVAS|IFRAME|EMBED|OBJECT)$/.test(e.tagName))) return false
  return String(getSelection()) === ''
})()`
/** 화면이 다시 그려지기를 기다리는 한도. 지나면 옛 화면이 찍힐 수 있으므로 찍지 않는다. */
const REPAINT_MS = 3000
/** 페이지의 코드와 섞이지 않는 실행 환경 번호. */
const SHOT_WORLD = 901

/** 방금 끈 강조 표시가 그림에 남지 않게, 화면이 몇 번 새로 그려질 때까지 기다린다. 한도 안에 그려지지 않으면 false. */
async function repainted(wc: WebContents): Promise<boolean> {
  const code = 'new Promise((r) => { let n = 4; const f = () => (--n ? requestAnimationFrame(f) : r()); f() })'
  let limit: NodeJS.Timeout | undefined
  const done = await Promise.race([
    wc.executeJavaScriptInIsolatedWorld(SHOT_WORLD, [{ code }]).then(
      () => true,
      () => false,
    ),
    new Promise<boolean>((r) => (limit = setTimeout(() => r(false), REPAINT_MS))),
  ])
  clearTimeout(limit)
  return done
}

/** 확장 프로그램이 보고 바꿀 수 있는 요청. */
const WEB_REQUESTS = ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*']

type Cdp = Awaited<ReturnType<BrowserHost['cdp']>>
const cdpOf = (dbg: WebContents['debugger']): Cdp => ({
  send: (method, params = {}, sessionId) => dbg.sendCommand(method, params, sessionId),
  on: (listener) => {
    const on = (_e: unknown, method: string, params: unknown, sessionId: string) =>
      listener(method, params, sessionId || undefined)
    dbg.on('message', on)
    return () => void dbg.off('message', on)
  },
})

export type DesktopBrowserHost = BrowserHost & {
  /** 내 페이지를 Pitter 창의 자리에 놓는다. null이면 뗀다. */
  place(pageId: unknown, bounds: unknown): void
  /** 페이지의 지금 화면(data URL). 메뉴가 겹친 내 페이지와, 보기만 하는 에이전트 페이지에 쓴다. */
  capture(pageId: unknown): Promise<string>
  /** 놓인 페이지에서 고른 입력 칸에 받아쓴 글을 넣는다. */
  insertText(pageId: unknown, text: unknown): Promise<boolean>
  /** 화면이 저장한 비밀번호를 다룬다. 이 앱의 창에서 온 것만 넘긴다. */
  passwords(act: unknown): Promise<unknown>
  /** 화면이 확장 프로그램을 다룬다. 이 앱의 창에서 온 것만 넘긴다. */
  extensions(act: unknown, screen: WebContents): Promise<unknown>
  /** 앱의 창이 새로 만들어졌다. */
  windowMade(w: BrowserWindow): void
  /** 놓은 페이지를 모두 뗀다. 페이지는 계속 산다. */
  detachAll(): void
  /** 1분이 지난 것으로 치고, 오래 보지 않은 탭을 내린다. */
  tick(minutes?: number): Promise<void>
  /** 끄기 전에 내 로그인을 저장한다. */
  flush(): Promise<void>
}

/** 붙인 개발자 도구를 가리키는 자리 이름. 페이지의 자리와 같은 길로 온다. */
const DEVTOOLS = 'devtools:'
/** 확장이 페이지 옆에 연 칸. */
const PANEL = 'panel:'

/** 화면에 알리는 받은 파일의 최대 수와, 받는 동안 알리는 간격. */
const MAX_DOWNLOADS = 50
const PROGRESS_MS = 300
/** 찾은 수를 기다리는 한도. */
const FIND_MS = 3000

/** 인증서를 믿고 열 수 있는 곳은 이 컴퓨터뿐이다(orca와 같다). */
const isLoopback = isLoopbackHost
/** 프록시가 CONNECT를 잇지 못했다(ERR_TUNNEL_CONNECTION_FAILED). */
const TUNNEL_FAILED = -111
const ROUTE_ERRORS: Record<RouteFailure, { code: number; text: string }> = {
  refused: { code: -102, text: 'ERR_CONNECTION_REFUSED' },
  blocked: { code: -20, text: 'ERR_BLOCKED_BY_CLIENT' },
  unreachable: { code: DEVICE_UNREACHABLE, text: 'ERR_PROXY_CONNECTION_FAILED' },
}

export function createBrowserHost(opts: {
  window: () => BrowserWindow | undefined
  /** 놓은 페이지에 초점이 들어갔다. spaceId는 에이전트 공간의 페이지일 때만 준다. */
  focused: (pageId: string, spaceId?: string) => void
  /** 에이전트 공간의 다운로드를 받는 폴더. 공간을 닫을 때 지운다. */
  downloadsDir: string
  ko: () => boolean
  /** 내 로그인을 암호화해 두는 파일. cipher가 없으면 저장하지 않는다. */
  /** 페이지를 보며 누른 단축키 가운데 Pitter 화면이 받을 것. */
  command: (key: 'find' | 'address' | 'history' | 'pick' | 'copy') => void
  /** 링크 위에 마우스를 올렸다. 벗어나면 빈 글이다. */
  hover: (pageId: string, url: string) => void
  search: () => BrowserSearch
  /** 내 탭의 페이지에 붙는 프리로드 파일. */
  preload: string
  /** 패스키를 기다리는지 알리는 프리로드 파일. 에이전트 페이지에도 붙는다. */
  passkeyPreload: string
  /** macOS가 이 앱에 카메라나 마이크를 허락했는지 보고, 처음이면 묻는다. */
  systemMedia: { has(kind: string): boolean; ask(kind: string): Promise<boolean> }
  loginFile: string
  cipher: Cipher | undefined
  /** 저장한 비밀번호를 두는 파일. 다른 프로필은 뒤에 id가 붙는다. */
  passwordFile: string
  owner: Owner
  /** 저장할지 묻는 로그인이 바뀌었다. */
  passwordOffers: (all: PasswordOffer[]) => void
  passwordUnfilled: (pageId: string) => void
  extensions: {
    /** 묶음과 프리로드가 있는 폴더, 목록과 자료를 두는 폴더. */
    files: string
    dir: string
    quiet: boolean
    /** 확장을 가져올 다른 브라우저의 자료가 있는 홈 폴더. */
    home: string
    /** 확장이 이 탭을 앞으로 가져오라고 한다. */
    show: (pageId: string) => void
  }
}): DesktopBrowserHost {
  const pages = new Map<string, Page>()
  /** 사용자가 이 맥에서 조작하려고 가져온 에이전트 공간. 원격 조작은 들어가지 않는다. */
  const taken = new Set<string>()
  /** 원격 화면에 맞춘 크기. 없으면 BROWSER_AGENT_SIZE다. */
  const sizes = new Map<string, { width: number; height: number }>()
  const byUser = (p: Page) => p.owner === 'user' || taken.has(p.spaceId)
  /** 공간마다 연 적이 있는 출처. localStorage를 옮길 때 쓴다. */
  const origins = new Map<string, Set<string>>()
  const visited = (spaceId: string) => {
    let all = origins.get(spaceId)
    if (!all) origins.set(spaceId, (all = new Set()))
    return all
  }
  /** 메모리에서 내린 탭의 앞뒤 기록. 다시 볼 때 되살린다. */
  const naps = new Map<string, { index: number; entries: Electron.NavigationEntry[] }>()
  const docks = createDevToolsDocks({
    changed: (pageId, open) => pages.has(pageId) && events?.state(pageId, { devtools: open }),
    key: (pageId, k) => {
      if (k.type !== 'keyDown' || pageKey(k, process.platform === 'darwin') !== 'devtools') return false
      void docks.drop(pageId)
      return true
    },
  })
  const sessions = new Map<string, { ses: Session; items: Set<DownloadItem> }>()
  let events: BrowserHostEvents | undefined
  let stage: BrowserWindow | undefined
  /** 내 탭에서 받은 파일. 먼저 받은 것이 앞이다. */
  const downloads = new Map<string, { view: BrowserDownload; item: DownloadItem; path: string }>()
  let downloadSeq = 0
  let progress: NodeJS.Timeout | undefined
  const tellDownloads = (now = true) => {
    if (!now) return void (progress ??= setTimeout(tellDownloads, PROGRESS_MS))
    clearTimeout(progress)
    progress = undefined
    events?.downloads([...downloads.values()].map((d) => ({ ...d.view })))
  }
  /** 사용자가 믿기로 한 이 컴퓨터의 인증서. 앱을 끄면 잊는다. */
  const trusted = new Set<string>()
  app.on('certificate-error', (e, wc, url, _error, cert, done) => {
    const p = pageOf(wc)
    const host = URL.parse(url)?.host
    if (!p || !host) return
    if (trusted.has(`${host} ${cert.fingerprint}`)) {
      e.preventDefault()
      return done(true)
    }
    p.cert = { host, fingerprint: cert.fingerprint }
  })

  // Electron은 정하지 않으면 첫 인증서를 자동으로 낸다. 어느 페이지에도 내 인증서를 내지 않는다.
  app.on('select-client-certificate', (e, wc, _url, _list, done) => {
    if (!pageOf(wc)) return
    e.preventDefault()
    done()
  })

  // 비밀번호를 묻는 사이트(HTTP 인증). 답하지 않으면 Electron이 요청을 취소한다.
  app.on('login', (e, wc, details, auth, done) => {
    const p = pageOf(wc)
    const route = p && routes.get(p.jar)
    if (auth.isProxy && route) {
      e.preventDefault()
      return void route.then(
        (r) => (isRoute(auth, r) ? done(r.user, r.password) : done()),
        () => done(),
      )
    }
    const from = origin(details.url)
    if (auth.isProxy || !p || !wc || !(p.owner === 'user' || (byUser(p) && p.placed)) || !/^https?:/.test(from)) return
    // 페이지에 든 다른 사이트의 그림이 비밀번호를 묻지 못하게 한다.
    if (!details.isRequestForNavigation && from !== origin(wc.getURL())) return
    const asked = openAsk(
      p,
      { kind: 'auth', from, ...(details.firstAuthAttempt ? {} : { retry: true as const }) },
      (a) => (a.ok ? done(a.user ?? '', a.password ?? '') : done()),
      `${from} ${auth.scheme} ${auth.realm}`,
    )
    if (asked) e.preventDefault()
  })

  /** 페이지의 창을 띄운다. 이미 다른 것을 묻고 있거나 물리친 뒤면 띄우지 않고 false를 준다. */
  const openAsk = (p: Page, view: NewAsk, answer: (a: AskAnswer) => void, key = ''): boolean => {
    if (p.ask && key && p.ask.key === key) {
      p.ask.answer.push(answer)
      return true
    }
    if (p.ask || p.quiet || pages.get(p.id) !== p) return false
    p.ask = { view: { ...view, id: randomUUID() }, key, answer: [answer] }
    events?.state(p.id, { prompt: p.ask.view })
    return true
  }
  const settle = (p: Page, a: AskAnswer) => {
    const { ask } = p
    if (!ask) return
    delete p.ask
    if (pages.get(p.id) === p) events?.state(p.id, { prompt: null })
    for (const f of ask.answer) f(a)
    for (const next of p.turns.splice(0)) next()
  }
  /** alert, confirm, prompt. Electron의 창은 앱 전체를 막고 prompt를 받지 않으므로 페이지 위에 직접 띄운다. */
  const takeDialogs = (p: Page) => {
    // 공개된 이벤트가 아니다. Electron을 올릴 때 시험이 확인한다.
    const wc = p.view.webContents as unknown as NodeJS.EventEmitter
    wc.removeAllListeners('-run-dialog')
    wc.on(
      '-run-dialog',
      (
        info: {
          frame?: { origin?: string } | null
          dialogType: string
          messageText: string
          defaultPromptText: string
        },
        done: (ok: boolean, text: string) => void,
      ) => {
        // 페이지에 든 다른 사이트가 이 사이트인 척하지 못하게, 물은 프레임을 밝힌다.
        const from = info.frame?.origin ?? origin(p.view.webContents.getURL())
        const { messageText: text } = info
        const kind = info.dialogType === 'confirm' || info.dialogType === 'prompt' ? info.dialogType : 'alert'
        const shown = openAsk(
          p,
          kind === 'prompt' ? { kind, from, text, value: info.defaultPromptText } : { kind, from, text },
          (a) => done(a.ok, a.ok ? (a.text ?? '') : ''),
        )
        if (!shown) done(false, '')
      },
    )
    p.view.webContents.ipc.on(BROWSER_PROMPT, (e, text: unknown, value: unknown) => {
      const from = e.senderFrame?.origin ?? ''
      const shown = openAsk(p, { kind: 'prompt', from, text: String(text), value: String(value) }, (a) => {
        e.returnValue = a.ok ? (a.text ?? '') : null
      })
      if (!shown) e.returnValue = null
    })
    wc.on('-cancel-dialogs', () => p.ask?.view.kind !== 'auth' && settle(p, { ok: false }))
  }

  const pageOf = (wc: WebContents | null) =>
    wc ? [...pages.values()].find((p) => p.view.webContents === wc) : undefined
  const live = (pageId: string) => {
    const wc = pages.get(pageId)?.view.webContents
    return wc && !wc.isDestroyed() ? wc : undefined
  }
  /** Pitter 화면이 놓을 수 있는 것은 내 페이지와, 내가 가져온 공간의 페이지뿐이다. */
  const placeable = (pageId: unknown) => {
    const p = typeof pageId === 'string' ? pages.get(pageId) : undefined
    return p && byUser(p) && !p.view.webContents.isDestroyed() ? p : undefined
  }

  /** 에이전트 페이지를 붙이는 투명 창. 표시하지 않은 창에서는 화면 전송이 되지 않는다(0단계). */
  const agentStage = (): BrowserWindow => {
    if (stage && !stage.isDestroyed()) {
      if (!stage.isVisible()) stage.showInactive()
      return stage
    }
    stage = new BrowserWindow({
      ...BROWSER_AGENT_SIZE,
      show: false,
      frame: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      title: 'Pitter browser',
      // 원격 화면이 이 맥의 화면보다 길 수 있다.
      enableLargerThanScreen: true,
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
    p.hideLogins?.()
    const w = opts.window()
    if (w && !w.isDestroyed()) {
      // 페이지가 받던 입력은 Pitter 화면(대화상자의 입력 칸 등)이 이어받는다.
      const wc = p.view.webContents
      const focused = !wc.isDestroyed() && wc.isFocused()
      w.contentView.removeChildView(p.view)
      if (focused) w.webContents.focus()
    }
    if (p.owner === 'agent' && pages.has(p.id)) toStage(p)
  }
  /** 투명 창에 있는 페이지의 크기를 맞춘다. 창 밖으로 나간 부분은 그려지지 않으므로 창도 맞춘다. */
  const fit = (p: Page) => {
    const size = sizes.get(p.spaceId) ?? BROWSER_AGENT_SIZE
    const all = [BROWSER_AGENT_SIZE, ...sizes.values()]
    agentStage().setContentSize(Math.max(...all.map((s) => s.width)), Math.max(...all.map((s) => s.height)))
    p.view.setBounds({ x: 0, y: 0, ...size })
  }
  /** 에이전트 페이지를 투명 창에 둔다. */
  const toStage = (p: Page) => {
    p.view.setBorderRadius(0)
    fit(p)
    agentStage().contentView.addChildView(p.view)
  }

  /** 목록에서 빼고 자리를 치운다. 에이전트 페이지가 없으면 투명 창도 감춘다. */
  /** 없앤 페이지인지 돌려준다. 재웠다 바로 다시 열면 같은 id의 새 페이지가 있으므로 id만 보지 않는다. */
  const forget = (p: Page): boolean => {
    if (pages.get(p.id) !== p) return false
    settle(p, { ok: false })
    p.passkeys?.forget()
    pages.delete(p.id)
    ext.gone(p.id)
    void docks.drop(p.id)
    detach(p)
    if (p.owner !== 'agent' || !stage || stage.isDestroyed()) return true
    stage.contentView.removeChildView(p.view)
    if ([...pages.values()].some((x) => x.owner === 'agent')) return true
    // 없애지 않고 감췄다가 다시 쓴다. 페이지를 닫는 중에 창을 없애면 드물게 Chromium의 검사에 걸려 앱이 죽는다.
    stage.hide()
    return true
  }

  const origin = (url: string) => URL.parse(url)?.origin ?? ''
  const recent = (p: Page) => Date.now() - p.input.at < GESTURE_MS

  /** 페이지 위에 묻고 답을 기다린다. 다른 것을 묻는 중이면 차례를 기다리고, 그사이 문서가 바뀌면 묻지 않는다. */
  const askOver = async (p: Page, view: NewAsk): Promise<AskAnswer> => {
    const { doc } = p
    while (p.ask) await new Promise<void>((r) => p.turns.push(r))
    if (p.doc !== doc || !p.placed) return { ok: false }
    return new Promise((done) => openAsk(p, view, done) || done({ ok: false }))
  }

  /**
   * 권한은 페이지가 보이는 동안에만 묻고 사이트와 종류마다 기억한다.
   * 내 탭의 답은 서비스가 저장하고, 에이전트 공간의 답은 앱을 끌 때까지만 여기에 둔다.
   */
  const spaceAnswers = new Map<string, boolean>()
  const answered = (spaceId: string, from: string, kind: string) =>
    isMine(spaceId) ? events?.answered(from, kind) : spaceAnswers.get(keyOf(spaceId, from, kind))
  const remember = (spaceId: string, from: string, kinds: string[], ok: boolean) => {
    if (isMine(spaceId)) return events?.remember(from, kinds, ok)
    for (const k of kinds) spaceAnswers.set(keyOf(spaceId, from, k), ok)
  }
  const keyOf = (spaceId: string, from: string, kind: string) => `${spaceId} ${from} ${kind}`
  const asking = new Map<string, Promise<boolean>>()
  const ask = async (p: Page, kinds: string[], from: string): Promise<boolean> => {
    if (kinds.length === 0 || !p.placed || from === '' || from === 'null') return false
    if (!kinds.every(isPermission) || kinds.some((k) => answered(p.spaceId, from, k) === false)) return false
    const open = kinds.filter((k) => answered(p.spaceId, from, k) === undefined)
    if (open.length === 0) return true
    // 같은 질문이 겹치면 먼저 띄운 답을 함께 쓴다.
    const key = keyOf(p.spaceId, from, open.join('+'))
    let pending = asking.get(key)
    if (!pending) {
      pending = askOver(p, { kind: 'permission', from, what: open })
        .then(({ ok, always }) => {
          // 닫기만 한 것은 기억하지 않아 다음에 다시 묻는다.
          if (ok || always) remember(p.spaceId, from, open, ok)
          return ok
        })
        .finally(() => asking.delete(key))
      asking.set(key, pending)
    }
    return pending
  }

  /** 사이트에 허락해도 macOS가 이 앱을 막으면 쓸 수 없다. */
  const bySystem = async (kinds: string[]) => {
    for (const k of kinds) if (!(await opts.systemMedia.ask(k))) return false
    return true
  }
  const askMedia = async (p: Page, kinds: string[], from: string) => (await ask(p, kinds, from)) && bySystem(kinds)

  /** 에이전트가 쓰는 페이지의 요청. 공간을 멈추고 승인 카드로 묻는다. 답하지 않은 것은 기억하지 않는다. */
  const askForAgent = async (p: Page, kinds: string[], from: string): Promise<boolean> => {
    const site = URL.parse(from)?.host
    if (!kinds.length || !site || !kinds.every((k) => AGENT_ASKS.has(k))) return false
    const known = kinds.map((k) => answered(p.spaceId, from, k))
    if (known.includes(false)) return false
    if (known.every(Boolean)) return true
    const ok = await events?.permission(p.id, site, kinds)
    if (ok !== undefined) remember(p.spaceId, from, kinds, ok)
    return ok === true
  }

  /** 다른 앱 열기는 사용자가 고르면 앱마다 기억한다. 사용자가 누른 뒤에만, 한 번에 하나만 묻는다. */
  let askingApp = false
  const askApp = async (p: Page, from: string, target: string | undefined): Promise<boolean> => {
    const scheme = target && URL.parse(target)?.protocol
    if (!scheme || askingApp || !p.placed || !recent(p)) return false
    const kind = `app:${scheme.slice(0, -1)}`
    if (answered(p.spaceId, from, kind)) return true
    askingApp = true
    try {
      const name = app.getApplicationNameForProtocol(target)
      const { ok, always } = await askOver(p, {
        kind: 'app',
        from,
        scheme: scheme.slice(0, -1),
        ...(name ? { app: name } : {}),
      })
      if (ok && always) remember(p.spaceId, from, [kind], true)
      return ok
    } finally {
      askingApp = false
    }
  }

  /** 보안 키에 든 계정이 여럿이면 고르게 한다. 고르지 않으면 요청을 취소한다. */
  const askAccount = async (d: Electron.SelectWebauthnAccountDetails): Promise<string | null> => {
    if (d.accounts.length <= 1) return d.accounts[0]?.credentialId ?? null
    const p = pageOf((d.frame && webContents.fromFrame(d.frame)) ?? null)
    if (!p || !byUser(p) || !p.placed) return null
    const accounts = d.accounts.map((a, i) => {
      const user = a.name?.trim()
      const name = a.displayName?.trim() || user || `#${i + 1}`
      return { name, ...(user && user !== name ? { detail: user } : {}) }
    })
    const timer = setTimeout(() => dropAccounts(p), ACCOUNT_MS)
    try {
      const from = d.frame?.origin ?? ''
      const { ok, text } = await askOver(p, { kind: 'account', from, site: d.relyingPartyId, accounts })
      return (ok && text ? d.accounts[Number(text)]?.credentialId : undefined) ?? null
    } finally {
      clearTimeout(timer)
    }
  }
  const dropAccounts = (p: Page) => p.ask?.view.kind === 'account' && settle(p, { ok: false })

  /** 앱 이름을 뺀 Electron의 값. */
  const agent = withoutApp(app.userAgentFallback)
  const mode = () => events?.identity() ?? 'native'
  const docSession = (): Session => {
    const known = sessions.get(DOCS)
    if (known) return known.ses
    const ses = session.fromPartition('pitter-docs')
    sessions.set(DOCS, { ses, items: new Set() })
    ses.setUserAgent(baseAgent(agent, mode()))
    // 요청 없이 이어 보기만 하는 것(preconnect)과 WebRTC의 TCP도 아무도 듣지 않는 곳으로 보낸다.
    void ses.setProxy({ mode: 'fixed_servers', proxyRules: '127.0.0.1:9', proxyBypassRules: '<-loopback>' })
    // 문서가 읽은 파일을 밖으로 보내지 못하게, 모두 막은 뒤에 파일을 읽는 길을 연다.
    ses.webRequest.onBeforeRequest((d, done) => {
      const ours = d.url.startsWith(`${DOC_SCHEME}://`)
      if (ours && d.resourceType === 'mainFrame') {
        const p = [...pages.values()].find((x) => live(x.id)?.id === d.webContentsId)
        if (p) events?.docStarted(p.id)
      }
      done({ cancel: !ours && !DOC_INSIDE.test(d.url) })
    })
    ses.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'fullscreen'))
    ses.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen')
    ses.on('will-download', (e) => e.preventDefault())
    ses.registerPreloadScript({ type: 'frame', filePath: opts.preload })
    ses.protocol.handle(DOC_SCHEME, (req) =>
      events && req.method === 'GET'
        ? events.readDoc({ url: req.url, range: req.headers.get('range') ?? undefined, signal: req.signal })
        : new Response(null, { status: 405 }),
    )
    return ses
  }
  const sessionOf = (spaceId: string, owner: Page['owner']): Session => {
    const known = sessions.get(spaceId)
    if (known) return known.ses
    if (spaceId === DOCS) return docSession()
    // `persist:`가 없으면 메모리에만 둔다. 내 로그인은 login이 암호화해 따로 저장한다(설계 7.4절).
    // 확장 프로그램을 켠 프로필만 디스크에 둔다. Electron은 메모리 세션에서 확장을 돌리지 못한다.
    const profile = profileOf(spaceId)
    const partition = profile && ext.partitionOf(profile)
    const ses = session.fromPartition(partition ?? `pitter-browser-${spaceId}`)
    const items = new Set<DownloadItem>()
    sessions.set(spaceId, { ses, items })
    const via = vias.get(spaceId)
    if (via) routes.set(spaceId, takeRoute(ses, via))
    ses.setUserAgent(baseAgent(agent, mode()))
    ses.webRequest.onBeforeSendHeaders({ urls: partition ? WEB_REQUESTS : REWRITTEN }, (d, done) => {
      const headers = headersFor(d.url, d.resourceType === 'mainFrame', d.requestHeaders, agent)
      done({ requestHeaders: (partition && ext.engine()?.headers(ses, d, headers)) || headers })
    })
    ses.webRequest.onBeforeRequest((d, done) => {
      const p = d.resourceType === 'mainFrame' && d.method !== 'GET' && pageOf(d.webContents ?? null)
      if (p) p.post = true
      const cancel = !events?.allows(d.url, !!via)
      const engine = partition && !cancel ? ext.engine() : undefined
      if (engine) engine.request(ses, d, done)
      else done({ cancel })
    })
    ses.setPermissionRequestHandler((wc, permission, done, details) => {
      const p = pageOf(wc)
      if (!p) return done(false)
      if (!byUser(p)) {
        const kinds =
          permission === 'media'
            ? mediaKinds((details as Electron.MediaAccessPermissionRequest).mediaTypes)
            : [permission]
        void askForAgent(p, kinds, origin(details.requestingUrl))
          .then((ok) => ok && (permission !== 'media' || bySystem(kinds)))
          .then(done, () => done(false))
        return
      }
      if (SAFE_PERMISSIONS.has(permission)) return done(true)
      const from = origin(details.requestingUrl)
      const answer =
        permission === 'openExternal'
          ? askApp(p, from, (details as Electron.OpenExternalPermissionRequest).externalURL)
          : permission === 'media'
            ? askMedia(p, mediaKinds((details as Electron.MediaAccessPermissionRequest).mediaTypes), from)
            : ask(p, [SAME_AS[permission] ?? permission], from)
      void answer.then(
        (ok) => {
          if (ok && permission === 'media') p.dirty = true
          done(ok)
        },
        () => done(false),
      )
    })
    ses.setPermissionCheckHandler((_wc, permission, from, details) => {
      if (SAFE_PERMISSIONS.has(permission)) return owner === 'user' || taken.has(spaceId)
      if (mayUseKey(permission, details.securityOrigin)) return owner === 'user' || taken.has(spaceId)
      const kinds =
        permission === 'media'
          ? mediaKinds(details.mediaType ? [details.mediaType] : [])
          : [SAME_AS[permission] ?? permission]
      return kinds.some(
        (k) => answered(spaceId, origin(from), k) === true && (permission !== 'media' || opts.systemMedia.has(k)),
      )
    })
    const names = new Set<string>()
    ses.on('will-download', (_e, item) => {
      const dir = owner === 'user' ? app.getPath('downloads') : join(opts.downloadsDir, spaceId)
      mkdirSync(dir, { recursive: true })
      // 확장의 처리기가 먼저 불려 이름이나 자리를 정해 둔다. 자리는 사용자가 저장 창에서 고른 것이다.
      const at = ext.placeOf(item)
      const path = at && 'path' in at ? at.path : freePath(dir, at?.name ?? item.getFilename(), names)
      names.add(path)
      item.setSavePath(path)
      items.add(item)
      if (owner === 'user') {
        const id = `d${++downloadSeq}`
        const view: BrowserDownload = {
          id,
          name: basename(path),
          received: 0,
          total: item.getTotalBytes(),
          state: 'active',
        }
        downloads.set(id, { view, item, path })
        for (const [old, d] of downloads)
          if (downloads.size > MAX_DOWNLOADS && d.view.state !== 'active') downloads.delete(old)
        item.on('updated', () => {
          view.received = item.getReceivedBytes()
          view.total = item.getTotalBytes()
          tellDownloads(false)
        })
        item.once('done', (_d, state) => {
          view.received = item.getReceivedBytes()
          view.state = state === 'completed' ? 'done' : state === 'cancelled' ? 'cancelled' : 'failed'
          tellDownloads()
        })
        tellDownloads()
      }
      item.once('done', (_d, state) => {
        items.delete(item)
        names.delete(path)
        if (state !== 'completed') return
        markDownloaded(path)
        if (owner === 'user') app.dock?.downloadFinished(path)
      })
    })
    ses.setDevicePermissionHandler((d) => mayUseKey(d.deviceType, d.origin) && isSecurityKey(d.device))
    ses.on('select-hid-device', (e, d, done) => {
      e.preventDefault()
      done(mayUseKey('hid', d.frame?.url) ? d.deviceList.find(isSecurityKey)?.deviceId : undefined)
    })
    ses.on('select-webauthn-account', (e, d, done) => {
      e.preventDefault()
      void askAccount(d).then(done, () => done(null))
    })
    ses.registerPreloadScript({ type: 'frame', filePath: opts.passkeyPreload })
    if (owner === 'user') ses.registerPreloadScript({ type: 'frame', filePath: opts.preload })
    if (owner === 'user') ses.cookies.on('changed', () => loginOf(spaceId).touch())
    return ses
  }

  /**
   * localhost로 가는 요청만 그 기기로 보내고, 나머지는 이 컴퓨터에서 바로 나간다.
   * 뒤의 `<-loopback>`이 `*`에서 loopback과 링크 로컬을 도로 빼고, 끝의 둘이 링크 로컬을 되돌린다(orca와 같다).
   */
  const takeRoute = async (ses: Session, via: string): Promise<RouteProxy> => {
    if (!events) throw new Error('아직 이어지지 않았다.')
    const route = await events.route(via)
    await ses.setProxy({
      mode: 'fixed_servers',
      proxyRules: `http://127.0.0.1:${route.port}`,
      proxyBypassRules: '*,<-loopback>,169.254.0.0/16,fe80::/10',
    })
    await ses.closeAllConnections()
    await signIn(ses, route)
    proxies.set(ses, route)
    // 프록시가 스스로 낸 실패는 페이지에 답이 아니라 끊긴 요청으로 보인다.
    ses.webRequest.onHeadersReceived((d, done) => {
      const failed = Object.entries(d.responseHeaders ?? {}).find(([k]) => k.toLowerCase() === ROUTE_HEADER)
      const p = failed && d.resourceType === 'mainFrame' && pageOf(d.webContents ?? null)
      if (p) p.unrouted = failed[1][0] as RouteFailure
      done({ cancel: !!failed })
    })
    return route
  }
  /** 프록시의 비밀번호를 세션에 넣는다. 프록시를 거치지 않으면 다른 답이 와서 실패한다. */
  const signIn = (ses: Session, route: RouteProxy) =>
    new Promise<void>((resolve, reject) => {
      const req = net.request({ url: `http://127.0.0.1:${route.port}/`, session: ses })
      req.on('login', (auth, done) => (isRoute(auth, route) ? done(route.user, route.password) : done()))
      req.on('response', (r) => {
        r.on('data', () => {})
        if (r.statusCode === 204) resolve()
        else reject(new Error(`기기로 가는 길을 열지 못했다: ${r.statusCode}`))
      })
      req.on('error', reject)
      req.end()
    })
  const isRoute = (auth: { isProxy: boolean; host: string; port: number }, route: RouteProxy | undefined) =>
    auth.isProxy && auth.host === '127.0.0.1' && auth.port === route?.port
  /** 쿠키를 두는 곳마다, localhost를 여는 기기. */
  const vias = new Map<string, string>()
  const routes = new Map<string, Promise<RouteProxy>>()
  const proxies = new WeakMap<Session, RouteProxy>()
  /** 페이지를 열지 못한 것이 다른 기기로 가는 길 때문이면 그 이유. */
  const unrouted = (p: Page, code: number): RouteFailure | undefined => {
    const why = p.unrouted
    delete p.unrouted
    const route = proxies.get(p.view.webContents.session)
    return route && code === TUNNEL_FAILED ? (route.failed() ?? 'refused') : why
  }
  /** 프로필 하나가 쓰는 곳 모두: 이 컴퓨터의 것과, 기기마다 따로 둔 것. */
  const jarsOf = (profile?: string): string[] => {
    const base = jarOf(profile)
    const file = `${basename(loginFile(base))}${AT}`
    const saved = (() => {
      try {
        return readdirSync(dirname(opts.loginFile))
      } catch {
        return []
      }
    })()
    const others = [
      ...saved.filter((n) => n.startsWith(file)).map((n) => `${base}${n.slice(file.length - AT.length)}`),
      ...[...sessions.keys()].filter((j) => j.startsWith(`${base}${AT}`)),
    ]
    return [base, ...new Set(others)]
  }

  /** 내 로그인을 둔 곳마다 파일 하나. 기본 프로필은 'me'다. */
  const logins = new Map<string, LoginStore & { storage: Login['storage'] }>()
  const states = new Map<string, 'locked' | 'off'>()
  /** 내 탭 하나의 localStorage를 적어 둔다. 제때 답하지 않으면 앞서 적은 값을 그대로 둔다. */
  const note = async (p: Page, limitMs: number) => {
    const wc = p.view.webContents
    const from = wc.isDestroyed() || p.jar === DOCS ? '' : origin(wc.getURL())
    // 읽는 중인 페이지에 시키면 다 읽을 때까지 미뤄지고, 그대로 앱을 끄면 끝나지 않는다.
    if (!/^https?:/.test(from) || wc.isLoadingMainFrame()) return
    let limit: NodeJS.Timeout | undefined
    const raw: unknown = await Promise.race([
      wc.executeJavaScriptInIsolatedWorld(999, [{ code: READ_STORAGE }]).catch(() => undefined),
      new Promise((r) => (limit = setTimeout(() => r(undefined), limitMs))),
    ])
    clearTimeout(limit)
    // 읽는 사이 옮겨 갔으면 다른 사이트의 것이다.
    if (raw !== undefined && !wc.isDestroyed() && origin(wc.getURL()) === from)
      loginOf(p.jar).storage[from] = entriesOf(raw)
  }
  /** 저장할 로그인이 바뀌었을 수 있다. 에이전트 공간과 미리보기는 저장하지 않는다. */
  const touch = (p: Page) => {
    if (p.owner === 'user' && p.jar !== DOCS) loginOf(p.jar).touch()
  }
  const loginOf = (jar: string) => {
    const known = logins.get(jar)
    if (known) return known
    const ses = () => sessionOf(jar, 'user')
    const login = createLoginStore({
      file: loginFile(jar),
      cipher: opts.cipher,
      read: async () => {
        await Promise.all([...pages.values()].filter((p) => p.jar === jar).map((p) => note(p, SAVE_READ_MS)))
        return { cookies: await readCookies(ses()), storage: made.storage }
      },
      restore: async (saved) => {
        made.storage = mergeStorage(saved.storage, made.storage)
        for (const o of Object.keys(saved.storage)) visited(jar).add(o)
        // 먼저 열어 쓰던 것이 있으면 그것이 새 것이다.
        await Promise.all([writeCookies(ses(), saved.cookies, true), writeStorage(ses(), saved.storage, true)])
      },
      state: (s) => {
        if (s === 'ready') states.delete(jar)
        else states.set(jar, s)
        const all = [...states.values()]
        events?.login(all.includes('off') ? 'off' : (all[0] ?? 'ready'))
      },
    })
    const made = Object.assign(login, { storage: {} as Login['storage'] })
    logins.set(jar, made)
    return made
  }
  const fileOf = (base: string, jar: string) => (jar === ME ? base : `${base}-${jar.slice(ME.length + 1)}`)
  const loginFile = (jar: string) => fileOf(opts.loginFile, jar)
  const passwords = createPasswords({
    window: opts.window,
    ko: opts.ko,
    cipher: opts.cipher,
    file: (jar) => fileOf(opts.passwordFile, jar),
    prefsFile: `${opts.passwordFile}.json`,
    owner: opts.owner,
    // id는 파일 이름이 된다.
    jarOf: (profile) => (profile === DEFAULT_PROFILE ? ME : /^[\w-]+$/.test(profile) ? jarOf(profile) : undefined),
    offers: opts.passwordOffers,
    unfilled: opts.passwordUnfilled,
  })

  /** 쿠키를 두는 곳을 쓰는 프로필. 다른 기기로 이어지는 것, 미리보기, 에이전트의 것은 없다. */
  const profileOf = (jar: string): string | undefined =>
    !isMine(jar) || jar.includes(AT) ? undefined : jar === ME ? DEFAULT_PROFILE : jar.slice(ME.length + 1)
  const jarBy = (profile: string) => jarOf(profile === DEFAULT_PROFILE ? undefined : profile)
  /**
   * 확장을 켜거나 끄면 세션이 디스크의 것과 메모리의 것 사이에서 바뀐다. 로그인은 옮기고 탭은 재운다.
   * 보던 탭은 화면이 바로 깨우고, 나머지는 볼 때 앞뒤 기록까지 되살아난다.
   */
  const move = async (profile: string, swap: () => Promise<void>): Promise<void> => {
    const jar = jarBy(profile)
    if (held.has(jar)) throw new Error('앞의 것이 아직 끝나지 않았다.')
    const waiting = new Map<string, Opening>()
    held.set(jar, waiting)
    const login = loginOf(jar)
    try {
      await login.ready()
      const old = sessionOf(jar, 'user')
      const all = [...pages.values()].filter((p) => p.jar === jar)
      await Promise.all(all.map((p) => note(p, CLOSE_READ_MS)))
      for (const p of all) if (pages.get(p.id) === p) sleep(p)
      const cookies = await readCookies(old)
      try {
        await swap()
      } finally {
        sessions.delete(jar)
        const now = sessionOf(jar, 'user')
        if (now !== old) {
          await Promise.all([writeCookies(now, cookies), writeStorage(now, login.storage)])
          await Promise.all([old.clearStorageData(), old.clearCache(), old.clearAuthCache()])
          login.touch()
        }
      }
    } finally {
      held.delete(jar)
      for (const o of waiting.values()) open(o)
    }
  }
  type Opening = Parameters<BrowserHost['open']>[0]
  /** 세션을 바꾸는 중인 곳마다, 끝나면 열 페이지. 도중에 열면 렌더러가 죽는다. */
  const held = new Map<string, Map<string, Opening>>()
  const ext = createExtensions({
    files: opts.extensions.files,
    dir: opts.extensions.dir,
    quiet: opts.extensions.quiet,
    home: opts.extensions.home,
    window: opts.window,
    ko: opts.ko,
    move,
    labelOf: (profile) => events?.profileName(profile) ?? (opts.ko() ? '기본 프로필' : 'Default profile'),
    openTab: (o) => {
      if (!events) throw new Error('아직 이어지지 않았다.')
      const id = events.openTab({ profile: o.profile, url: o.url, background: !o.active })
      if (o.active) opts.extensions.show(id)
      return id
    },
    closeTab: (id) => events?.closeTab(id),
    showTab: opts.extensions.show,
    panels: (ids) => {
      for (const id of panels.keys()) if (!ids.includes(id)) dropPanel(id)
    },
    panelKeys: (wc, page) => {
      const on = (e: Electron.Event, k: Electron.Input) => {
        const p = pages.get(page() ?? '')
        const key = p && k.type === 'keyDown' ? pageKey(k, process.platform === 'darwin') : undefined
        if (!key) return
        e.preventDefault()
        onKey(p!, key)
      }
      wc.on('before-input-event', on)
      return () => void (wc.isDestroyed() || wc.off('before-input-event', on))
    },
  })
  /** 확장이 연 옆 칸. 화면이 자리를 처음 알려 줄 때 만든다. */
  const panels = new Map<string, { view: WebContentsView; window?: BrowserWindow }>()
  const unplacePanel = (d: { view: WebContentsView; window?: BrowserWindow }) => {
    if (d.window && !d.window.isDestroyed()) d.window.contentView.removeChildView(d.view)
    delete d.window
  }
  const dropPanel = (id: string) => {
    const d = panels.get(id)
    if (!d) return
    panels.delete(id)
    unplacePanel(d)
    const wc = d.view.webContents as WebContents | undefined
    if (wc && !wc.isDestroyed()) wc.close()
  }
  const placePanel = (id: string, w: BrowserWindow, bounds: Rect | null) => {
    let d = panels.get(id)
    if (!bounds) return void (d && unplacePanel(d))
    if (!d) {
      let view: WebContentsView | undefined
      ext.engine()?.panel(id, (partition) => {
        const ses = session.fromPartition(partition)
        view = ext.make(
          ses,
          () => new WebContentsView({ webPreferences: { session: ses, sandbox: true, contextIsolation: true } }),
        )
        return view.webContents
      })
      if (!view) return
      panels.set(id, (d = { view }))
      view.webContents.once('destroyed', () => dropPanel(id))
    }
    d.view.setBounds(bounds)
    if (d.window === w) return
    unplacePanel(d)
    d.window = w
    w.contentView.addChildView(d.view)
  }

  const add = (p: Pick<Page, 'id' | 'spaceId' | 'owner' | 'jar'>, webContents?: WebContents): Page => {
    const ses = sessionOf(p.jar, p.owner)
    const make = () =>
      new WebContentsView({
        ...(webContents ? { webContents } : {}),
        webPreferences: {
          session: ses,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          // 안쪽 프레임에도 프리로드를 붙인다. 로그인 창은 다른 사이트의 iframe일 때가 많다. Node는 열리지 않는다.
          nodeIntegrationInSubFrames: true,
          // 뒤에서 열리거나 옮겨 가는 페이지가 내 입력 초점을 가져가지 않게 한다.
          focusOnNavigation: false,
          ...(p.owner === 'agent' ? { backgroundThrottling: false } : { safeDialogs: true }),
        },
      })
    const profile = profileOf(p.jar)
    const extended = profile !== undefined && ext.partitionOf(profile) !== undefined
    const view = extended ? ext.make(ses, make) : make()
    view.setBackgroundColor('#ffffff')
    // 시안 4.3절의 페이지 영역 모서리.
    if (p.owner === 'user') view.setBorderRadius(8)
    const page: Page = {
      ...p,
      view,
      placed: false,
      hidden: 0,
      input: { at: 0, popup: false },
      emulation: {},
      turns: [],
      doc: 0,
    }
    pages.set(p.id, page)
    if (p.jar !== DOCS)
      page.passkeys = trackPasskeys(view.webContents, (passkey) => {
        if (pages.get(p.id) === page) events?.state(p.id, { passkey })
      })
    if (p.owner === 'agent') {
      // 경고 창은 사용자 화면에 띄우지 않고 CDP로 답한다. 빼지 않으면 Electron이 창을 연다.
      view.webContents.removeAllListeners('-run-dialog')
      view.webContents.debugger.attach('1.3')
      // 보이지 않는 페이지의 소리가 사용자에게 들리지 않게 한다.
      view.webContents.setAudioMuted(!taken.has(p.spaceId))
      toStage(page)
    } else {
      takeDialogs(page)
      if (p.jar === DOCS) shutIn(page)
      else
        page.hideLogins = passwords.attach({
          id: p.id,
          jar: baseOf(p.jar),
          wc: view.webContents,
          placed: () => page.placed,
          bounds: () => view.getBounds(),
        }).hide
    }
    watch(page)
    if (extended) ext.opened(p.id, profile, view.webContents)
    return page
  }

  /** 미리보는 문서가 밖으로 나가지 못하게 한다. 사용자가 누른 웹 링크만 주소를 보이고 묻는다. */
  const shutIn = (p: Page) => {
    const wc = p.view.webContents
    // WebRTC는 요청을 막는 곳을 거치지 않는다.
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    const leave = (e: { preventDefault(): void }, url: string) => {
      // 웹이 아닌 주소의 origin은 모두 'null'이라 이름으로 견준다.
      if (url.startsWith(`${DOC_SCHEME}://${URL.parse(wc.getURL())?.host}/`)) return
      e.preventDefault()
      void askLeave(p, url)
    }
    wc.on('will-navigate', (e, url) => leave(e, url))
    wc.on('will-redirect', (e, url) => leave(e, url))
  }
  const askLeave = async (p: Page, url: string) => {
    if (!/^https?:/.test(url) || !recent(p) || !p.placed) return
    const { ok } = await askOver(p, { kind: 'link', from: p.view.webContents.getURL(), url })
    if (ok) events?.openFrom(p.id, { url }, false)
  }

  const watch = (p: Page) => {
    const wc = p.view.webContents
    // 주소로 옮긴 뒤 그 출처를 기억한다.
    const seen = () => {
      const from = wc.isDestroyed() ? '' : origin(wc.getURL())
      if (/^https?:/.test(from)) visited(p.jar).add(from)
      touch(p)
    }
    const onInput = (type: string) => {
      if (type !== 'mouseDown' && type !== 'keyDown' && type !== 'rawKeyDown') return
      p.input = { at: Date.now(), popup: false }
      delete p.quiet
    }
    if (p.owner === 'user')
      wc.on('console-message', (e) => {
        if (pages.get(p.id) !== p) return
        const at = e.sourceId ? `${e.sourceId.split(/[?#]/)[0]!.split('/').at(-1)}:${e.lineNumber}` : ''
        const level = e.level === 'warning' ? 'warn' : e.level
        events?.console(p.id, { level, text: e.message, ...(at ? { from: at } : {}) })
      })
    wc.on('focus', () => {
      if (!p.placed) return
      opts.focused(p.id, p.owner === 'agent' ? p.spaceId : undefined)
      // 확장이 보는 지금 탭은 나란히 놓인 것 중 쓰고 있는 페이지다.
      if (profileOf(p.jar)) ext.active(p.id)
    })
    wc.on('before-mouse-event', (e, m) => {
      onInput(m.type)
      if (!byUser(p) || !p.placed) return
      // 옆 단추. Electron의 타입에는 없지만 'back'과 'forward'로 온다.
      const button = m.button as string | undefined
      if (m.type === 'mouseUp' && button === 'back') return wc.navigationHistory.goBack()
      if (m.type === 'mouseUp' && button === 'forward') return wc.navigationHistory.goForward()
      const to = m.type === 'mouseWheel' ? wheelZoom(m as Electron.MouseWheelInputEvent) : undefined
      if (!to) return
      e.preventDefault()
      if (Date.now() - (p.wheel ?? 0) < WHEEL_MS) return
      p.wheel = Date.now()
      events?.zoomBy(p.id, to)
    })
    if (p.owner === 'user') {
      wc.on('update-target-url', (_e, url) => p.placed && opts.hover(p.id, url))
      wc.on('audio-state-changed', (e) => {
        if (!e.audible) p.quietAt = Date.now()
        tell({ audible: e.audible })
      })
      wc.on('page-favicon-updated', (_e, icons) => {
        const icon = icons[0]
        if (icon) tell({ icon })
      })
      wc.on('dom-ready', () => fitWidth(p))
      const can = (to: 'back' | 'forward') =>
        to === 'back' ? wc.navigationHistory.canGoBack() : wc.navigationHistory.canGoForward()
      trackSwipe({
        contents: wc,
        isSuppressed: () => !p.placed || !byUser(p),
        canNavigate: can,
        onUpdate: (u) => {
          if (wc.isDestroyed()) return
          wc.send(SWIPE_SHOW, u.kind === 'progress' ? { direction: u.direction, progress: u.progress } : null)
          if (u.kind !== 'commit' || !can(u.direction)) return
          if (u.direction === 'back') wc.navigationHistory.goBack()
          else wc.navigationHistory.goForward()
        },
      })
    }
    wc.on('before-input-event', (e, k) => {
      onInput(k.type)
      const down = k.type === 'keyDown' || k.type === 'rawKeyDown'
      if (down && [...k.key].length === 1 && !k.meta && !k.control) p.dirty = true
      if (down && byUser(p) && p.placed && isCopy(k)) void copyKey(p)
      const key = down && byUser(p) && p.placed ? pageKey(k, process.platform === 'darwin') : undefined
      if (!key) return
      e.preventDefault()
      onKey(p, key)
    })
    wc.on('enter-html-full-screen', () => {
      const w = opts.window()
      if (!p.placed || !w) return
      p.full = true
      const fill = () => {
        const [width = 0, height = 0] = w.getContentSize()
        if (p.full && !wc.isDestroyed()) p.view.setBounds({ x: 0, y: 0, width, height })
      }
      fill()
      p.view.setBorderRadius(0)
      w.on('resize', fill)
      wc.once('leave-html-full-screen', () => {
        w.off('resize', fill)
        delete p.full
        p.view.setBorderRadius(8)
        lay(p)
      })
    })
    wc.on('context-menu', (_e, params) => {
      const w = opts.window()
      if (!byUser(p) || !p.placed || !w) return
      const items = pageMenu(
        params,
        {
          ko: opts.ko(),
          search: opts.search(),
          canGoBack: wc.navigationHistory.canGoBack(),
          canGoForward: wc.navigationHistory.canGoForward(),
        },
        {
          back: () => wc.navigationHistory.goBack(),
          forward: () => wc.navigationHistory.goForward(),
          reload: () => wc.reload(),
          replace: (word) => wc.replaceMisspelling(word),
          learn: (word) => void wc.session.addWordToSpellCheckerDictionary(word),
          openTab: (url) => events?.openFrom(p.id, { url }, true),
          external: openExternal,
          copy: (text) => clipboard.writeText(text),
          copyImage: () => wc.copyImageAt(params.x, params.y),
          saveImage: (url) => wc.downloadURL(url),
          search: (text) => events?.openFrom(p.id, { search: text }, false),
          print: () => wc.print({}),
          inspect: () =>
            void (docks.isOpen(p.id, wc) ? Promise.resolve() : openDevTools(p, 'dock')).then(
              () => !wc.isDestroyed() && wc.inspectElement(params.x, params.y),
            ),
        },
      )
      const added = profileOf(p.jar) ? ext.engine()?.pageMenu(wc, params) : undefined
      if (added) items.push(...extensionItems(added, (c) => ext.engine()?.menuClick(c)))
      Menu.buildFromTemplate(items).popup({ window: w })
    })
    bindTabSwitch(wc, () => (p.placed && wc.isFocused() ? opts.window()?.webContents : undefined))
    // 닫는 중인 옛 페이지의 늦은 알림이, 같은 번호로 다시 연 페이지의 상태를 덮지 않게 한다.
    const tell = (patch: Parameters<BrowserHostEvents['state']>[1]) => {
      if (pages.get(p.id) === p) events?.state(p.id, patch)
    }
    // 열지 못한 주소를 멈출 때의 주소로 덮지 않게 한다.
    let failed = false
    const report = () => {
      if (wc.isDestroyed() || failed || p.blank) return
      tell({
        url: wc.getURL() || 'about:blank',
        // 제목이 없는 빈 페이지는 주소를 제목으로 준다.
        title: wc.getTitle() === 'about:blank' ? '' : wc.getTitle(),
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward(),
      })
    }
    // 페이지가 받지 않는 파일을 끌어 놓으면 그 파일로 옮겨 가려 한다. 보던 페이지를 막힌 화면으로 바꾸지 않는다.
    wc.on('will-navigate', (e, url) => url.startsWith('file:') && e.preventDefault())
    wc.on('did-start-loading', () => tell({ loading: true }))
    // 다운로드나 취소로 끝난 이동이면 원래 주소로 되돌린다. 앞의 읽기가 끝난 알림은 새 이동을 시작한
    // 뒤에도 오므로, 잠깐 뒤에 정말 멈췄는지 보고 알린다.
    wc.on('did-stop-loading', () => {
      touch(p)
      setTimeout(() => {
        if (wc.isDestroyed() || wc.isLoading()) return
        // 실제 주소를 먼저 알려야, 열다 만 주소가 방문 기록에 남지 않는다.
        report()
        tell({ loading: false })
      }, 30)
    })
    wc.on('did-start-navigation', (d) => {
      if (!d.isMainFrame || d.isSameDocument) return
      failed = false
      // 주소 줄에서 옮긴 것은 사용자가 한 일이다.
      if (!d.initiator) delete p.quiet
      if (p.ask?.view.kind === 'auth') settle(p, { ok: false })
      if (p.owner === 'user') {
        opts.hover(p.id, '')
        // 새 문서가 그려지기 전에 그 사이트의 색 구성으로 바꾼다.
        look(p, d.url, events?.displayOf(d.url).scheme)
      }
      tell({ error: null })
    })
    wc.on('did-navigate', (_e, url) => {
      if (!p.blank || url === 'about:blank') return
      // 먼저 띄운 빈 페이지로는 뒤로 가지 않는다.
      delete p.blank
      wc.navigationHistory.clear()
    })
    // 창을 띄운 문서가 사라졌다.
    wc.on('did-navigate', () => {
      p.doc++
      settle(p, { ok: false })
      if (p.post) p.dirty = true
      else delete p.dirty
      delete p.post
    })
    wc.on('did-navigate', report)
    wc.on('did-navigate', (_e, url) => {
      const d = p.owner === 'user' ? events?.displayOf(url) : undefined
      if (!d) return
      wc.setZoomFactor(d.zoom / 100)
      look(p, url, d.scheme)
      p.fit = d.fit
    })
    wc.on('did-navigate', seen)
    wc.on('did-navigate-in-page', (_e, _url, isMain) => isMain && report())
    wc.on('page-title-updated', (_e, title) => tell({ title: title === 'about:blank' ? '' : title }))
    wc.on('did-fail-load', (_e, code, text, url, isMain) => {
      if (!isMain || code === ERR_ABORTED) return
      delete p.blank
      failed = true
      const host = URL.parse(url)
      const trustable =
        p.owner === 'user' && p.cert !== undefined && host?.host === p.cert.host && isLoopback(host.hostname)
      const why = unrouted(p, code)
      tell({
        url,
        title: '',
        error: why ? ROUTE_ERRORS[why] : { code, text },
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward(),
        ...(trustable && text.startsWith('ERR_CERT') ? { trustable: true } : {}),
      })
    })
    wc.on('render-process-gone', (_e, d) => {
      settle(p, { ok: false })
      // 멈춘 에이전트 페이지는 닫아, 기다리던 동작이 바로 실패하게 한다.
      if (p.owner === 'agent' && d.reason !== 'clean-exit') {
        const gone = forget(p)
        wc.close()
        if (gone) events?.closed(p.id)
      } else if (d.reason !== 'clean-exit')
        tell({ loading: false, error: { code: d.exitCode, text: `renderer ${d.reason}` } })
    })
    // 떠나기를 막는 페이지: 내 탭은 묻고, 에이전트 페이지는 그냥 떠난다.
    wc.on('will-prevent-unload', (e) => {
      const w = opts.window()
      if (!byUser(p) || !w || !p.placed) return e.preventDefault()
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
      if (forget(p)) events?.closed(p.id)
    })
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (p.jar === DOCS) {
        void askLeave(p, url)
        return { action: 'deny' }
      }
      // 내 탭에서는 누른 뒤에만, 한 번 누르면 하나만 연다. 광고가 탭을 채우지 못하게 한다.
      if (byUser(p)) {
        if (!recent(p) || p.input.popup) {
          events?.blocked(p.id, url)
          return { action: 'deny' }
        }
        p.input.popup = true
      }
      const id = events?.popup(p.id, url, disposition === 'background-tab')
      if (!id) return { action: 'deny' }
      const profile = profileOf(p.jar)
      if (profile && ext.partitionOf(profile)) ext.expect(wc.session)
      return {
        action: 'allow',
        // 기본값은 연 탭을 닫을 때 새 창도 닫는다. 일반 브라우저처럼 남긴다.
        outlivesOpener: true,
        // Electron이 만든 webContents를 그대로 써야 opener가 이어진다(로그인 팝업).
        createWindow: (o) => {
          const made = (o as { webContents?: WebContents }).webContents
          const child = add({ id, spaceId: p.spaceId, owner: p.owner, jar: p.jar }, made)
          if (!made) void child.view.webContents.loadURL(url || 'about:blank').catch(() => {})
          if (p.owner === 'agent') events?.opened(id)
          return child.view.webContents
        },
      }
    })
  }

  const wheelZoom = (m: Electron.MouseWheelInputEvent): 'in' | 'out' | undefined => {
    const on = (names: string[]) => m.modifiers?.some((x) => names.includes(x)) ?? false
    if (on(['alt', 'shift']) || !m.deltaY) return undefined
    if (!on(process.platform === 'darwin' ? ['control', 'ctrl', 'meta', 'command', 'cmd'] : ['control', 'ctrl']))
      return undefined
    return m.deltaY < 0 ? 'in' : 'out'
  }

  const openExternal = (url: string) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url).catch(() => {})
  }

  const onKey = (p: Page, key: PageKey) => {
    const wc = p.view.webContents
    if (key === 'back') return wc.navigationHistory.goBack()
    if (key === 'forward') return wc.navigationHistory.goForward()
    if (key === 'hardReload') return wc.reloadIgnoringCache()
    if (key === 'devtools') return void openDevTools(p)
    if (key === 'zoomIn') return events?.zoomBy(p.id, 'in')
    if (key === 'zoomOut') return events?.zoomBy(p.id, 'out')
    if (key === 'zoomReset') return events?.zoomBy(p.id, 'reset')
    // 받을 칸이 Pitter 화면에 있다.
    opts.window()?.webContents.focus()
    opts.command(key)
  }

  /** 고른 글이 없을 때 누른 복사는 요소를 골라 복사하는 것으로 받는다(orca와 같다). 글이 있으면 페이지가 복사한다. */
  const copyKey = async (p: Page) => {
    const wc = p.view.webContents
    const frame = wc.focusedFrame ?? wc.mainFrame
    const empty: unknown = await frame.executeJavaScript(NOTHING_TO_COPY).catch(() => false)
    if (empty === true && p.placed && !wc.isDestroyed()) opts.command('copy')
  }
  /** to가 없으면 열고 닫는다. 내 탭은 칸 안에, 가져온 공간의 페이지는 따로 창에 연다. */
  const openDevTools = async (p: Page, to?: 'dock' | 'window' | 'close') => {
    const wc = p.view.webContents
    to ??= docks.isOpen(p.id, wc) ? 'close' : 'dock'
    if (to === 'close') return docks.close(p.id, wc)
    return to === 'dock' && p.owner === 'user' ? docks.open(p.id, wc) : docks.detach(p.id, wc)
  }

  /** 페이지 자리와 흉내 낸 크기를 맞춘다. */
  const lay = (p: Page) => {
    if (!p.area || p.full) return
    const view = viewOf(p.emulation.view)
    p.view.setBounds(view ? fitView(view, p.area) : p.area)
    p.hideLogins?.()
  }
  const emulate = (p: Page) => {
    lay(p)
    // 요소를 고르는 동안에는 그쪽이 붙어 있다. 끝날 때 다시 부른다.
    if (inspecting.has(p.id)) return
    void applyEmulation(p.view.webContents, p.emulation, p.area).catch((e: unknown) =>
      console.error('[pitter] 화면 흉내를 적용하지 못했다', e),
    )
  }
  const inspecting = new Set<string>()
  /** 주소에 맞는 색 구성과 브라우저 정보를 적용한다. */
  const look = (p: Page, url: string, scheme: 'light' | 'dark' | undefined) => {
    const now = p.emulation
    const next = pageAgent({ url, mobile: viewOf(now.view)?.mobile === true, mode: mode(), ua: agent })
    if (now.scheme === scheme && now.agent?.userAgent === next?.userAgent) return
    now.scheme = scheme
    now.agent = next
    emulate(p)
  }
  const fitWidth = (p: Page) => {
    const wc = p.view.webContents
    if (wc.isDestroyed()) return
    void wc.executeJavaScriptInIsolatedWorld(FIT_WORLD, [{ code: fitWidthScript(p.fit === true) }]).catch(() => {})
  }

  const icons = new Map<string, Promise<{ type: string; data: Uint8Array } | undefined>>()
  const fetchIcon = async (url: string, jar: string) => {
    await routes.get(jar)
    const r = await sessionOf(jar, 'user').fetch(url, { signal: AbortSignal.timeout(ICON_MS) })
    const type = r.headers.get('content-type')?.split(';')[0]?.trim() ?? ''
    if (!r.ok || !/^image\/[a-z0-9.+-]+$/i.test(type) || Number(r.headers.get('content-length') ?? 0) > ICON_MAX) {
      await r.body?.cancel().catch(() => {})
      return undefined
    }
    const data = new Uint8Array(await r.arrayBuffer())
    return data.length && data.length <= ICON_MAX ? { type, data } : undefined
  }

  /** 찾은 수는 여러 번 나뉘어 온다. 마지막 것을 준다. */
  const find = (wc: WebContents, a: { text: string; next?: boolean; back?: boolean }): Promise<BrowserFound> =>
    new Promise((done) => {
      let last: BrowserFound = { active: 0, total: 0 }
      const end = () => {
        clearTimeout(limit)
        if (!wc.isDestroyed()) wc.off('found-in-page', on)
        done(last)
      }
      const on = (_e: unknown, r: Electron.Result) => {
        if (r.requestId !== id) return
        last = { active: r.activeMatchOrdinal, total: r.matches }
        if (r.finalUpdate) end()
      }
      const limit = setTimeout(end, FIND_MS)
      wc.on('found-in-page', on)
      // Electron에서 findNext: true는 새로 찾기, false는 찾던 것의 다음이다.
      const id = wc.findInPage(a.text, { forward: !a.back, findNext: !a.next })
    })

  /** 이 페이지에 가는 쿠키, 이 출처에 저장한 것을 지운다. */
  const forgetSite = async (p: Page): Promise<void> => {
    const wc = p.view.webContents
    const at = URL.parse(wc.getURL())
    if (!at || !/^https?:$/.test(at.protocol)) return
    const login = loginOf(p.jar)
    await login.ready()
    const { cookies } = wc.session
    for (const c of await cookies.get({ url: at.href })) {
      const host = c.domain?.replace(/^\./, '') ?? at.hostname
      await cookies.remove(`${c.secure ? 'https' : 'http'}://${host}${c.path ?? '/'}`, c.name)
    }
    await wc.session.clearStorageData({ origin: at.origin })
    delete login.storage[at.origin]
    visited(p.jar).delete(at.origin)
    login.touch()
    if (!wc.isDestroyed()) wc.reload()
  }

  type Act<K extends BrowserAct['do']> = Extract<BrowserAct, { do: K }>
  const mute = (p: Page, on: boolean) => {
    if (p.owner !== 'user') return
    p.view.webContents.setAudioMuted(on)
    events?.state(p.id, { muted: on })
  }
  const answerAsk = (p: Page, a: Act<'answer'>) => {
    if (p.ask?.view.id !== a.id) return
    // 취소한 뒤에도 거듭 띄우는 페이지에 붙잡히지 않게 한다. 다시 누르면 풀린다.
    if (!a.ok && !a.always) p.quiet = true
    return settle(p, a)
  }
  const answerPasskey = (p: Page, a: Act<'passkey'>) => {
    const asked = p.passkeys?.waiting
    if (!asked || asked.id !== a.id) return
    if (a.to === 'open') return openExternal(passkeyUrl(p.view.webContents.getURL(), asked.from))
    p.passkeys?.cancel()
    return void dropAccounts(p)
  }
  const viewAs = (p: Page, id: Act<'view'>['id']) => {
    // 에이전트 페이지는 에이전트의 CDP가 붙어 있고 크기도 따로 정한다.
    if (p.owner !== 'user') return
    p.emulation.view = id ?? undefined
    emulate(p)
    look(p, p.view.webContents.getURL(), p.emulation.scheme)
    events?.state(p.id, { view: id })
  }

  /** 화면이 보낸 자리를 창의 좌표로 바꾼다. 가려져 크기가 없으면 null, 쓸 수 없는 값이면 undefined. */
  const areaIn = (w: BrowserWindow | undefined, bounds: unknown): Rect | null | undefined => {
    const b = bounds as Partial<Rect> | undefined
    const n = [b?.x, b?.y, b?.width, b?.height]
    if (!w || w.isDestroyed() || !n.every((v): v is number => Number.isFinite(v))) return undefined
    const zoom = w.webContents.getZoomFactor()
    const [x, y, width, height] = n.map((v) => Math.round(v * zoom)) as [number, number, number, number]
    return width < 1 || height < 1 ? null : { x, y, width, height }
  }
  const putPage = (p: Page, w: BrowserWindow, at: Rect) => {
    const resized = p.area?.width !== at.width || p.area.height !== at.height
    p.area = at
    if (resized && p.emulation.view) emulate(p)
    else lay(p)
    if (p.placed) return
    // 탭 그룹을 나누면 여러 페이지가 함께 놓인다. 에이전트 공간은 탭이 하나라 그 안에서는 한 페이지만 보인다.
    if (p.owner === 'agent') for (const other of pages.values()) if (other.spaceId === p.spaceId) detach(other)
    p.placed = true
    if (profileOf(p.jar)) ext.active(p.id)
    if (p.owner === 'agent') {
      if (stage && !stage.isDestroyed()) stage.contentView.removeChildView(p.view)
      p.view.setBorderRadius(8)
    }
    w.contentView.addChildView(p.view)
    if (p.wantsFocus) p.view.webContents.focus()
    p.wantsFocus = false
  }

  /** 적던 글, 보낸 양식, 답을 기다리는 물음, 이어 갈 주소가 있다. */
  const unfinished = (p: Page) => p.dirty === true || p.post === true || p.ask !== undefined || p.next !== undefined

  /** 내리면 잃는 것이 있는 탭인지. 확실히 없을 때만 false다. */
  const inUse = async (p: Page): Promise<boolean> => {
    const wc = p.view.webContents
    const now = () =>
      pages.get(p.id) !== p ||
      wc.isDestroyed() ||
      p.owner !== 'user' ||
      p.placed ||
      unfinished(p) ||
      events?.linked(p.id) === true ||
      inspecting.has(p.id) ||
      wc.isLoading() ||
      wc.isCurrentlyAudible() ||
      wc.isBeingCaptured() ||
      docks.isOpen(p.id, wc) ||
      Date.now() - (p.quietAt ?? 0) < RECENT_AUDIO_MS ||
      !/^https?:/.test(wc.getURL()) ||
      // 뒤에서 알림을 보내는 사이트다.
      events?.answered(origin(wc.getURL()), 'notifications') === true ||
      [...downloads.values()].some((d) => d.view.state === 'active')
    if (now()) return true
    let limit: NodeJS.Timeout | undefined
    const busy: unknown = await Promise.race([
      wc.executeJavaScriptInIsolatedWorld(SHOT_WORLD, [{ code: BUSY_SCRIPT }]).catch(() => true),
      new Promise((r) => (limit = setTimeout(() => r(true), SAVE_READ_MS))),
    ])
    clearTimeout(limit)
    return busy !== false || now()
  }
  const nap = async (p: Page): Promise<void> => {
    // 아직 쓰는 탭은 다시 처음부터 센다.
    if (await inUse(p)) {
      if (p.dirty || p.placed) p.hidden = 0
      return
    }
    await note(p, CLOSE_READ_MS)
    if (pages.get(p.id) !== p || p.placed) return
    sleep(p)
  }
  /** 앞뒤 기록만 남기고 페이지를 없앤다. */
  const sleep = (p: Page) => {
    const { navigationHistory: h } = p.view.webContents
    naps.set(p.id, { index: h.getActiveIndex(), entries: h.getAllEntries() })
    forget(p)
    events?.napped(p.id)
    ext.napped(p.id)
    p.view.webContents.close()
  }
  const tick = async (minutes = 1): Promise<void> => {
    const hidden = new Map<string, number>()
    for (const p of pages.values()) {
      p.hidden = p.placed ? 0 : p.hidden + minutes
      if (p.owner === 'user' && !p.placed) hidden.set(p.id, p.hidden)
    }
    const due = dueToRest(hidden, events?.restHours() ?? 0, critical())
    await Promise.all(due.map((id) => nap(pages.get(id)!)))
  }
  const critical = () => {
    try {
      return memoryCritical(process.platform, process.getSystemMemoryInfo())
    } catch {
      return false
    }
  }
  // 컴퓨터가 잠들면 타이머도 멈추므로, 깨어 있던 시간만 센다.
  setInterval(() => void tick(), 60_000).unref()

  /** 주소를 연다. 내 탭은 저장한 로그인을 되살린 뒤에 연다. */
  const go = (p: Page, url: string) => {
    const kept = naps.get(p.id)
    naps.delete(p.id)
    const back = kept?.entries[kept.index]?.url === url ? kept : undefined
    const load = () => {
      const wc = live(p.id)
      void (back ? wc?.navigationHistory.restore(back) : wc?.loadURL(url))?.catch(() => {})
    }
    if (p.owner !== 'user' || p.jar === DOCS) return load()
    p.next = url
    const mine = () => {
      // 기다리는 사이 다른 주소로 바꿨으면 그쪽만 연다.
      if (p.next !== url) return false
      delete p.next
      return true
    }
    // 프록시를 넣기 전에 열면 이 컴퓨터의 localhost가 열린다.
    void Promise.resolve(routes.get(p.jar))
      .then(() => loginOf(p.jar).ready())
      // 확장이 다 켜지기 전에 읽기 시작한 요청은 Electron이 버린다.
      .then(() => ext.ready(profileOf(p.jar)))
      .then(
        () => mine() && load(),
        () => mine() && events?.state(p.id, { url, loading: false, error: ROUTE_ERRORS.unreachable }),
      )
  }

  const open = (o: Opening): void => {
    const { pageId, spaceId, owner, url, profile, doc, via } = o
    const jar = doc ? DOCS : owner === 'user' ? jarOf(profile, via) : spaceId
    const waiting = held.get(jar)
    if (waiting) return void waiting.set(pageId, o)
    if (via) vias.set(jar, via)
    const p = add({ id: pageId, spaceId, owner, jar })
    // 빈 새 탭은 읽지 않는다. 늦게 끝난 about:blank가 바로 적은 주소를 덮고, 뒤로 가기에도 남는다.
    if (owner === 'user' && url === 'about:blank') return events?.state(pageId, { loading: false })
    if (owner === 'user') return go(p, url)
    // 아무 문서도 열지 않은 페이지는 CDP 명령에 답하지 않는다(2단계 시험). 서버가 답하지 않는 주소에
    // 묶이지 않도록 빈 페이지를 먼저 띄운다. 실패는 did-fail-load로 알린다.
    p.ready = p.view.webContents.loadURL('about:blank').catch(() => {})
    if (url === 'about:blank') return
    p.blank = true
    void p.ready.then(() =>
      live(pageId)
        ?.loadURL(url)
        .catch(() => {}),
    )
  }

  return {
    bind: (e) => {
      events = e
      // 이전 실행이 비정상 종료로 남긴 에이전트 다운로드를 지운다. 두 번째로 켠 앱은 건드리지 않는다.
      if (app.hasSingleInstanceLock()) rmSync(opts.downloadsDir, { recursive: true, force: true })
    },
    open,
    navigate: (pageId, url) => {
      const waiting = [...held.values()].find((w) => w.has(pageId))
      if (waiting) return void waiting.set(pageId, { ...waiting.get(pageId)!, url })
      const wc = live(pageId)
      if (!wc) return
      const p = pages.get(pageId)
      if (p) go(p, url)
      if (p?.placed) wc.focus()
      else if (p) p.wantsFocus = true
    },
    back: (pageId) => live(pageId)?.navigationHistory.goBack(),
    act: (pageId, a) => {
      const p = pages.get(pageId)
      const wc = live(pageId)
      if (!p || !wc) return
      switch (a.do) {
        case 'forward':
          return wc.navigationHistory.goForward()
        case 'stop':
          return wc.stop()
        case 'hardReload':
          return wc.reloadIgnoringCache()
        case 'find':
          return find(wc, a)
        case 'findEnd':
          return wc.stopFindInPage('keepSelection')
        case 'devtools':
          return openDevTools(p, a.to)
        case 'external':
          return openExternal(wc.getURL())
        case 'print':
          return wc.print({}, (_ok, why) => {
            if (why && why !== 'Print job canceled') console.error(`[pitter] 인쇄하지 못했다: ${why}`)
          })
        case 'mute':
          return mute(p, a.on)
        case 'answer':
          return answerAsk(p, a)
        case 'passkey':
          return answerPasskey(p, a)
        case 'forgetSite':
          return p.owner === 'user' ? forgetSite(p) : undefined
        case 'trust':
          if (!p.cert) return
          trusted.add(`${p.cert.host} ${p.cert.fingerprint}`)
          return wc.reload()
        case 'view':
          return viewAs(p, a.id)
      }
    },
    display: (pageId, d) => {
      const p = pages.get(pageId)
      if (p?.owner !== 'user' || p.view.webContents.isDestroyed()) return
      p.view.webContents.setZoomFactor(d.zoom / 100)
      look(p, p.view.webContents.getURL(), d.scheme)
      if (p.fit === d.fit) return
      p.fit = d.fit
      fitWidth(p)
    },
    identify: () => {
      const base = baseAgent(agent, mode())
      for (const { ses } of sessions.values()) ses.setUserAgent(base)
      for (const p of pages.values()) {
        const wc = live(p.id)
        if (!wc) continue
        wc.setUserAgent(base)
        if (p.owner === 'user') look(p, wc.getURL(), p.emulation.scheme)
      }
    },
    icon: (url, at) => {
      const jar = at?.via ? jarOf(at.profile, at.via) : ME
      const key = `${jar} ${url}`
      let icon = icons.get(key)
      if (!icon) {
        icons.set(key, (icon = fetchIcon(url, jar)))
        // 받지 못한 것은 다음에 다시 받는다.
        icon.then((x) => x ?? icons.delete(key)).catch(() => icons.delete(key))
        if (icons.size > ICONS_KEPT) icons.delete(icons.keys().next().value!)
      }
      return icon
    },
    clearData: async (profile) => {
      const clear = async (jar: string) => {
        // 이번에 열지 않은 기기의 것은 파일뿐이다.
        if (jar.includes(AT) && !sessions.has(jar)) return rmSync(loginFile(jar), { force: true })
        const login = loginOf(jar)
        await login.ready()
        login.storage = {}
        visited(jar).clear()
        const ses = sessionOf(jar, 'user')
        const kept = ext.originsOf(profileOf(jar))
        await Promise.all([
          // 확장의 저장소와 등록은 사이트 데이터가 아니다.
          kept.length ? ses.clearData({ excludeOrigins: kept }) : ses.clearStorageData(),
          ses.clearCache(),
          ses.clearAuthCache(),
        ])
        const route = proxies.get(ses)
        if (route) await signIn(ses, route)
        login.touch()
        for (const p of pages.values()) if (p.jar === jar) live(p.id)?.reload()
      }
      await Promise.all(jarsOf(profile).map(clear))
    },
    addCookies: async (cookies, profile) => {
      const jar = jarOf(profile)
      // 저장한 로그인을 되살리는 중이어도 넣는다. 되살리기는 이미 있는 쿠키를 덮지 않는다.
      await loginOf(jar).ready()
      const n = await writeCookies(sessionOf(jar, 'user'), cookies)
      loginOf(jar).touch()
      return n
    },
    addPasswords: (rows, profile) => passwords.merge(rows, jarOf(profile)),
    dropProfile: async (profile) => {
      const drop = async (jar: string) => {
        logins.get(jar)?.stop()
        logins.delete(jar)
        states.delete(jar)
        origins.delete(jar)
        const known = sessions.get(jar)
        sessions.delete(jar)
        routes.delete(jar)
        for (const item of known?.items ?? []) item.cancel()
        rmSync(loginFile(jar), { force: true })
        if (known) await Promise.all([known.ses.clearStorageData(), known.ses.clearCache(), known.ses.clearAuthCache()])
      }
      passwords.drop(jarOf(profile))
      await ext.drop(profile)
      await Promise.all(jarsOf(profile).map(drop))
    },
    download: (id, a) => {
      const d = downloads.get(id)
      if (!d) return
      if (a === 'cancel') return d.item.cancel()
      if (d.view.state === 'done') shell.showItemInFolder(d.path)
    },
    reload: (pageId) => live(pageId)?.reload(),
    close: (pageId) => {
      naps.delete(pageId)
      for (const w of held.values()) w.delete(pageId)
      const p = pages.get(pageId)
      if (!p) return
      forget(p)
      const wc = p.view.webContents
      const shut = () => {
        if (wc && !wc.isDestroyed()) wc.close()
      }
      if (p.owner !== 'user') return shut()
      // 닫기 전에 localStorage를 적어 둔다. 멈춘 페이지는 기다리지 않는다.
      void note(p, CLOSE_READ_MS).finally(() => {
        touch(p)
        shut()
      })
    },
    control: (spaceId, who) => {
      if (who === 'user') taken.add(spaceId)
      else taken.delete(spaceId)
      sizes.delete(spaceId)
      for (const p of pages.values()) {
        if (p.spaceId !== spaceId || p.view.webContents.isDestroyed()) continue
        if (who !== 'user') {
          settle(p, { ok: false })
          detach(p)
        }
        if (!p.placed) fit(p)
        // 서버가 아직 답하지 않은 이동은 CDP 명령까지 붙잡는다. 멈추고 빈 페이지로 돌려준다.
        if (who === 'agent' && p.blank) {
          delete p.blank
          p.view.webContents.stop()
        }
        p.view.webContents.setAudioMuted(who !== 'user')
      }
    },
    resize: (spaceId, size) => {
      sizes.set(spaceId, size)
      for (const p of pages.values())
        if (p.spaceId === spaceId && !p.placed && !p.view.webContents.isDestroyed()) fit(p)
    },
    message: async (pageId, d) => {
      const w = opts.window()
      const p = pages.get(pageId)
      if (!w || !p) return false
      const isKo = opts.ko()
      const leave = d.type === 'beforeunload'
      const choice = d.type === 'confirm' || leave
      const { response } = await dialog.showMessageBox(w, {
        type: choice ? 'question' : 'info',
        message: leave
          ? isKo
            ? '이 페이지를 나갈까요? 저장하지 않은 내용이 사라질 수 있어요.'
            : 'Leave this page? Unsaved changes may be lost.'
          : d.message,
        detail: URL.parse(p.view.webContents.getURL())?.host ?? '',
        buttons: leave
          ? isKo
            ? ['나가기', '머무르기']
            : ['Leave', 'Stay']
          : choice
            ? isKo
              ? ['확인', '취소']
              : ['OK', 'Cancel']
            : [isKo ? '확인' : 'OK'],
        defaultId: 0,
        cancelId: choice ? 1 : 0,
      })
      // 글을 받는 창(prompt)은 Electron처럼 받지 않는다.
      return d.type !== 'prompt' && response === 0
    },
    copyLogin: async (from, to, site) => {
      const open = (id: string) => sessionOf(id, id === ME ? 'user' : 'agent')
      const login = loginOf(ME)
      // 되살리기 전에는 저장하지 않으므로, 내 브라우저로 옮길 때도 먼저 연다.
      await login.ready()
      if (from === 'me' && login.locked)
        throw new Error('저장한 로그인을 아직 열지 못했다. 맥의 확인 창에 답한 뒤 다시 승인한다.')
      const { count, storage: copied } = await copySite(open(from), open(to), site, [...visited(from)])
      if (to === 'me') {
        // 내 탭이 아직 열지 않은 출처도 저장되게 한다.
        for (const o of visited(from)) if (belongs(URL.parse(o)?.hostname ?? '', site)) visited('me').add(o)
        login.storage = mergeStorage(login.storage, copied)
        login.touch()
      }
      return count
    },
    resetLogin: () => logins.forEach((l) => l.reset()),
    flush: async () => void (await Promise.all([ext.close(), ...[...logins.values()].map((l) => l.flush())])),
    listed: ext.listed,
    cdp: async (pageId) => {
      const p = pages.get(pageId)
      if (p?.owner !== 'agent') throw new Error(`에이전트 페이지가 아니다: ${pageId}`)
      await p.ready
      return cdpOf(p.view.webContents.debugger)
    },
    inspect: async (pageId) => {
      const p = pages.get(pageId)
      const wc = p?.owner === 'user' ? live(pageId) : undefined
      if (!wc) throw new Error(`내 페이지가 아니다: ${pageId}`)
      const { debugger: dbg } = wc
      // 개발자 도구처럼 먼저 붙은 것이 있으면 여기서 실패한다.
      if (!dbg.isAttached()) dbg.attach('1.3')
      inspecting.add(pageId)
      return {
        cdp: cdpOf(dbg),
        done: () => {
          inspecting.delete(pageId)
          if (wc.isDestroyed()) return
          // 고르기가 남긴 설정까지 지우고, 흉내 내던 것이 있으면 다시 붙인다.
          if (dbg.isAttached()) dbg.detach()
          emulate(p!)
        },
      }
    },
    holdMouse: (pageId) => {
      const p = pages.get(pageId)
      const wc = live(pageId)
      if (!p || !wc) throw new Error(`페이지가 없다: ${pageId}`)
      let listener: ((at: { x: number; y: number; shift?: boolean }) => void) | undefined
      let down = false
      let over = false
      /** 고르는 쪽이 다시 보낼 누름을 기다리는가. 그 누름만 검사에 닿게 둔다. */
      let replay = false
      // 검사 도구가 준비되기 전에 누르면 첫 위치만 보관한다.
      let pending: { x: number; y: number; shift?: boolean } | undefined
      // 마우스의 신호에는 Shift가 담겨 오지 않아 키의 신호로 안다. 초점은 페이지나 창에 있다.
      let shift = false
      const onKey = (_e: unknown, i: Electron.Input) =>
        void (shift = i.shift && !(i.type === 'keyUp' && i.key === 'Shift'))
      const heard = [wc, opts.window()?.webContents].filter((c) => c !== undefined)
      for (const c of heard) c.on('before-input-event', onKey)
      const off = () => void wc.off('before-mouse-event', hold)
      const hold = (e: Electron.Event, m: Electron.MouseInputEvent) => {
        if (m.type === 'mouseUp') {
          // 고른 누름의 뗌은 고르기가 끝난 뒤에 온다. 그것까지 막는다.
          if (down || !over) e.preventDefault()
          down = false
          if (over) off()
        } else if (m.type === 'mouseDown') {
          if (over) return off()
          // 다시 보낸 누름은 늘 한 번 누름이다. 그사이 온 더블클릭의 두 번째 누름은 막는다.
          if (replay && m.button === 'left' && m.clickCount === 1) {
            replay = false
            return
          }
          e.preventDefault()
          down = true
          const w = opts.window()
          if (m.button !== 'left' || replay || pending || !w || w.isDestroyed()) return
          // iframe 안에서는 x·y가 그 안의 좌표라, 화면 좌표에서 구한다.
          const [from, view, zoom] = [w.getContentBounds(), p.view.getBounds(), wc.getZoomFactor()]
          const point = {
            x: ((m.globalX ?? 0) - from.x - view.x) / zoom,
            y: ((m.globalY ?? 0) - from.y - view.y) / zoom,
            ...(shift ? { shift: true } : {}),
          }
          if (!listener) {
            pending = point
            return
          }
          replay = true
          listener(point)
        }
      }
      wc.on('before-mouse-event', hold)
      return {
        onPress: (l) => {
          if (over) return
          listener = l
          if (pending) {
            const point = pending
            pending = undefined
            replay = true
            l(point)
          }
        },
        done: () => {
          over = true
          for (const c of heard) if (!c.isDestroyed()) c.off('before-input-event', onKey)
          if (!down && !wc.isDestroyed()) off()
        },
      }
    },
    focus: (pageId) => live(pageId)?.focus(),
    shot: async (pageId, rect) => {
      const p = pages.get(pageId)
      const wc = live(pageId)
      if (!p?.placed || !wc) return ''
      // 렌더러의 animation frame과 합성 화면의 갱신 시점은 다르다.
      // 이전 화면이 남을 수 있는 첫 캡처는 한 픽셀만 읽어 버린 뒤 다시 그리기를 기다린다.
      await wc.capturePage({ x: 0, y: 0, width: 1, height: 1 }).catch(() => {})
      if (!p.placed || wc.isDestroyed()) return ''
      if (!(await repainted(wc))) return ''
      if (!p.placed || wc.isDestroyed()) return ''
      const zoom = wc.getZoomFactor()
      const view = p.view.getBounds()
      const left = Math.max(0, Math.floor((rect.x - SHOT_PAD) * zoom))
      const top = Math.max(0, Math.floor((rect.y - SHOT_PAD) * zoom))
      const width = Math.min(view.width, Math.ceil((rect.x + rect.width + SHOT_PAD) * zoom)) - left
      const height = Math.min(view.height, Math.ceil((rect.y + rect.height + SHOT_PAD) * zoom)) - top
      if (width < 1 || height < 1) return ''
      const image = await wc.capturePage({ x: left, y: top, width, height })
      return image.isEmpty() ? '' : image.toPNG().toString('base64')
    },
    dropSpace: async (spaceId) => {
      const known = sessions.get(spaceId)
      sessions.delete(spaceId)
      taken.delete(spaceId)
      sizes.delete(spaceId)
      origins.delete(spaceId)
      for (const k of spaceAnswers.keys()) if (k.startsWith(`${spaceId} `)) spaceAnswers.delete(k)
      for (const item of known?.items ?? []) item.cancel()
      rmSync(join(opts.downloadsDir, spaceId), { recursive: true, force: true })
      if (known) await Promise.all([known.ses.clearStorageData(), known.ses.clearCache()])
    },
    place: (raw, bounds) => {
      const w = opts.window()
      const after = (prefix: string) =>
        typeof raw === 'string' && raw.startsWith(prefix) ? raw.slice(prefix.length) : undefined
      const tools = after(DEVTOOLS)
      const panel = after(PANEL)
      const p = panel ? undefined : placeable(tools ?? raw)
      if (!p && !panel) return
      const at = bounds === null ? null : areaIn(w, bounds)
      if (at === undefined) return
      if (panel) return w && placePanel(panel, w, at)
      if (!p) return
      if (tools) return w && docks.place(tools, w, at)
      if (!w || !at) return detach(p)
      putPage(p, w, at)
    },
    capture: async (pageId) => {
      const id = typeof pageId === 'string' ? pageId : ''
      const wc = id.startsWith(DEVTOOLS)
        ? docks.view(id.slice(DEVTOOLS.length))
        : (id.startsWith(PANEL) ? panels.get(id.slice(PANEL.length)) : pages.get(id))?.view.webContents
      if (!wc || wc.isDestroyed()) return ''
      const image = await wc.capturePage().catch(() => undefined)
      return image && !image.isEmpty() ? `data:image/jpeg;base64,${image.toJPEG(85).toString('base64')}` : ''
    },
    insertText: async (pageId, text) => {
      const p = placeable(pageId)
      const wc = p?.placed ? p.view.webContents : undefined
      if (!wc || wc.isDestroyed() || typeof text !== 'string' || !text || text.length > DICTATION_MAX) return false
      return insertDictation(wc.mainFrame, text).catch(() => false)
    },
    passwords: passwords.act,
    extensions: ext.act,
    windowMade: ext.window,
    detachAll: () => {
      for (const p of pages.values()) detach(p)
      for (const d of panels.values()) unplacePanel(d)
      docks.unplaceAll()
    },
    tick,
  }
}
