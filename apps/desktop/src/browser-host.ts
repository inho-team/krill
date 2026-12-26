import { bindTabSwitch } from './tab-switch.js'
// Shows browser pages as WebContentsViews. The server's BrowserService decides spaces, limits, and addresses.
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
import { cdpOf, isOpen, loadedOf } from './browser-cdp.js'
import { applyEmulation, fitView, viewOf, type Emulation } from './browser-emulate.js'
import { belongs, copySite, entriesOf, READ_STORAGE, readCookies, writeCookies, writeStorage } from './browser-login.js'
import { holdMouse } from './browser-hold.js'
import { remoteHands } from './browser-lend.js'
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
  /** Where cookies and logins are kept. One per space for agents, one per profile for me. */
  jar: string
  view: WebContentsView
  placed: boolean
  /** Navigated from the address bar but not placed yet, so give it focus when it is placed. */
  wantsFocus?: boolean
  /** Address to open after saved logins are restored. */
  next?: string
  /** When the agent page becomes able to take CDP commands. */
  ready?: Promise<void>
  /** On the blank page shown before opening the address. */
  blank?: true
  /** When the user last pressed, and whether that press opened a new window. */
  input: { at: number; popup: boolean }
  emulation: Emulation
  /** Bounds reported by the screen. The emulated screen is centered inside them. */
  area?: Rect
  /** Showing a video or similar in the full window. */
  full?: true
  /** Fit to width is on for the site. */
  fit?: true
  /** The dialog waiting for an answer. One at a time. Requests for the same login share one answer. */
  ask?: { view: PageAsk; key: string; answer: ((a: AskAnswer) => void)[] }
  /** After a dialog is dismissed, show no more until the user touches the page again. */
  quiet?: true
  /** Questions waiting for the one before them to finish. */
  turns: (() => void)[]
  /** Goes up each time the document changes. */
  doc: number
  /** When the wheel last changed the zoom. */
  wheel?: number
  /** Minutes in a row not viewed. Time while the computer sleeps does not count. */
  hidden: number
  /** Text was typed in this document, or it is the response to a submitted form, or it uses the camera or microphone. Unloading would lose it. */
  dirty?: true
  /** Navigating because a form was just submitted. */
  post?: true
  /** When sound last stopped. */
  quietAt?: number
  /** Closes the list of saved logins. Only on my tabs. */
  hideLogins?: () => void
  /** Requests waiting for a passkey. None on previews. */
  passkeys?: Passkeys
  /** Why the proxy that opens another device's localhost could not fetch this document. */
  unrouted?: RouteFailure
  /** The last blocked certificate. */
  cert?: { host: string; fingerprint: string }
}
/** Where the default profile's cookies are kept. Other profiles add an id. */
const ME = 'me'
/** Worktree file previews. They share one session cut off from the outside, and each document has its own origin, so storage is separate. */
const DOCS = 'docs'
/** Addresses that do not go outside. The last two are Chromium's PDF viewer and the resources of that screen. */
const DOC_INSIDE =
  /^(data:|blob:|devtools:|chrome-extension:\/\/mhjfbmdgcfjbbpaeojofohoefgiehjai\/|chrome:\/\/(resources|theme)\/)/
/** Length of dictated text inserted at once. */
const DICTATION_MAX = 20_000
/** via: pages that open localhost on another device. Kept apart per device so cookies do not mix with this computer's localhost. */
const jarOf = (profile?: string, via?: string) =>
  `${ME}${profile ? `-${profile}` : ''}${via ? `${AT}${createHash('sha256').update(via).digest('hex').slice(0, 16)}` : ''}`
const AT = '-at-'
/** Where the profile's cookies are kept, without the device. */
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

/** Allowed without asking. Usable only from a user action and gives out no information. */
const SAFE_PERMISSIONS = new Set([
  'clipboard-sanitized-write',
  'pointerLock',
  'fullscreen',
  // Embedded frames of other sites using their own cookies (social login), and keeping stored data from being cleared. Same as orca.
  'storage-access',
  'persistent-storage',
])
/** Navigation the user stopped (including being replaced by a new one). Not an error. */
const ERR_ABORTED = -3

/** New windows and other apps can open only within this time after a press. Login popups sometimes wait for a server reply before opening. */
const GESTURE_MS = 5000

/** Permissions to ask the user about while an agent uses the page. Others, such as notifications, are denied without asking. */
const AGENT_ASKS = new Set(['camera', 'microphone', 'geolocation', 'clipboard-read'])
const CLOSE_READ_MS = 300
/** How long to wait for an account to be chosen on a security key (same as orca). */
const ACCOUNT_MS = 60_000
/** Keeps a frozen tab from blocking the other logins when saving. */
const SAVE_READ_MS = 1000

/** One turn of the wheel sends several events. Change only one step per this interval. */
const WHEEL_MS = 80
/** Site icon. Not downloaded if large or slow. */
const ICON_MAX = 256 * 1024
const ICON_MS = 5000
const ICONS_KEPT = 200

const isPermission = (k: string): k is BrowserPermission => (BROWSER_PERMISSIONS as readonly string[]).includes(k)
/** Names that Electron calls differently. */
const SAME_AS: Record<string, BrowserPermission> = {
  midiSysex: 'midi',
  'local-network-access': 'local-network',
  'loopback-network': 'local-network',
}

/** Requested devices (video, audio) in our names. Anything unknown is left as is so the request is denied. */
const mediaKinds = (types: readonly string[] | undefined) =>
  (types ?? []).map((t) => (t === 'video' ? 'camera' : t === 'audio' ? 'microphone' : t))

/** Mark that the file came from the internet. macOS checks a downloaded app on opening only if it is there. Electron does not leave it by itself. */
function markDownloaded(path: string): void {
  if (process.platform !== 'darwin') return
  const value = `0081;${Math.floor(Date.now() / 1000).toString(16)};Pitter;`
  execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', value, path], (e) => {
    if (e) console.error('[pitter] Could not mark the downloaded file as quarantined')
  })
}

/** Margin captured around the picked element (CSS px). */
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
/** Limit for waiting until the screen is repainted. Past it an old screen could be captured, so nothing is captured. */
const REPAINT_MS = 3000
/** Id of an execution world that does not mix with the page's code. */
const SHOT_WORLD = 901

/** Waits until the screen has repainted a few times so the highlight just turned off is not in the image. false if not painted within the limit. */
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

/** Requests that extensions can see and change. */
const WEB_REQUESTS = ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*']

export type DesktopBrowserHost = BrowserHost & {
  /** Places my page in the bounds in the Pitter window. null detaches it. */
  place(pageId: unknown, bounds: unknown): void
  /** The page's current screen (data URL). Used for my pages covered by a menu, and for view-only agent pages. */
  capture(pageId: unknown): Promise<string>
  /** Inserts dictated text into the focused input of the placed page. */
  insertText(pageId: unknown, text: unknown): Promise<boolean>
  /** The screen manages saved passwords. Only requests from this app's windows are passed on. */
  passwords(act: unknown): Promise<unknown>
  /** The screen manages extensions. Only requests from this app's windows are passed on. */
  extensions(act: unknown, screen: WebContents): Promise<unknown>
  /** A new app window was created. */
  windowMade(w: BrowserWindow): void
  /** Detaches all placed pages. The pages stay alive. */
  detachAll(): void
  /** Acts as if one minute passed and unloads tabs not viewed for long. */
  tick(minutes?: number): Promise<void>
  /** Saves my logins before quitting. */
  flush(): Promise<void>
}

/** Bounds name for docked developer tools. Comes the same way as page bounds. */
const DEVTOOLS = 'devtools:'
/** Panel an extension opened beside the page. */
const PANEL = 'panel:'

/** Most downloads reported to the screen, and the interval between reports while downloading. */
const MAX_DOWNLOADS = 50
const PROGRESS_MS = 300
/** Limit for waiting for the match count. */
const FIND_MS = 3000

/** Certificates can be trusted and opened only for this computer (same as orca). */
const isLoopback = isLoopbackHost
/** The proxy could not connect the CONNECT (ERR_TUNNEL_CONNECTION_FAILED). */
const TUNNEL_FAILED = -111
const ROUTE_ERRORS: Record<RouteFailure, { code: number; text: string }> = {
  refused: { code: -102, text: 'ERR_CONNECTION_REFUSED' },
  blocked: { code: -20, text: 'ERR_BLOCKED_BY_CLIENT' },
  unreachable: { code: DEVICE_UNREACHABLE, text: 'ERR_PROXY_CONNECTION_FAILED' },
}

export function createBrowserHost(opts: {
  window: () => BrowserWindow | undefined
  /** Focus entered the placed page. spaceId is given only for a page of an agent space. */
  focused: (pageId: string, spaceId?: string) => void
  /** Folder for downloads of agent spaces. Deleted when the space closes. */
  downloadsDir: string
  ko: () => boolean
  /** File where my logins are stored encrypted. Not saved without cipher. */
  /** Shortcuts pressed while viewing a page that the Pitter screen should take. */
  command: (key: 'find' | 'address' | 'history' | 'pick' | 'copy') => void
  /** The mouse moved over a link. Empty string when it leaves. */
  hover: (pageId: string, url: string) => void
  search: () => BrowserSearch
  /** Preload file attached to pages of my tabs. */
  preload: string
  /** Preload file that reports whether a passkey is awaited. Attached to agent pages too. */
  passkeyPreload: string
  /** Checks whether macOS allowed this app the camera or microphone, and asks the first time. */
  systemMedia: { has(kind: string): boolean; ask(kind: string): Promise<boolean> }
  loginFile: string
  cipher: Cipher | undefined
  /** File where saved passwords are kept. Other profiles add an id. */
  passwordFile: string
  owner: Owner
  /** The login asked about saving has changed. */
  passwordOffers: (all: PasswordOffer[]) => void
  passwordUnfilled: (pageId: string) => void
  extensions: {
    /** Folder with the bundle and preloads, and folder for the list and data. */
    files: string
    dir: string
    quiet: boolean
    /** Home folder with the data of other browsers to import extensions from. */
    home: string
    /** The extension asks to bring this tab to the front. */
    show: (pageId: string) => void
  }
}): DesktopBrowserHost {
  const pages = new Map<string, Page>()
  /** Agent spaces the user took over to control on this Mac. Remote control is not included. */
  const taken = new Set<string>()
  /** My pages lent to the phone, and whether they were muted before. */
  const lent = new Map<string, boolean>()
  /** Pages kept in the transparent window: agent pages and my lent pages. */
  const staged = (p: Page) => p.owner === 'agent' || lent.has(p.id)
  /** Size matched to a remote screen or a UI check. One per space or page. BROWSER_AGENT_SIZE if absent. */
  const sizes = new Map<string, { width: number; height: number }>()
  const byUser = (p: Page) => p.owner === 'user' || taken.has(p.spaceId)
  /** Origins ever opened, per space. Used when moving localStorage. */
  const origins = new Map<string, Set<string>>()
  const visited = (spaceId: string) => {
    let all = origins.get(spaceId)
    if (!all) origins.set(spaceId, (all = new Set()))
    return all
  }
  /** Back and forward history of tabs unloaded from memory. Restored when viewed again. */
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
  /** Files downloaded in my tabs. Oldest first. */
  const downloads = new Map<string, { view: BrowserDownload; item: DownloadItem; path: string }>()
  let downloadSeq = 0
  let progress: NodeJS.Timeout | undefined
  const tellDownloads = (now = true) => {
    if (!now) return void (progress ??= setTimeout(tellDownloads, PROGRESS_MS))
    clearTimeout(progress)
    progress = undefined
    events?.downloads([...downloads.values()].map((d) => ({ ...d.view })))
  }
  /** Certificates of this computer the user chose to trust. Forgotten when the app quits. */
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

  // Unless told otherwise, Electron sends the first certificate automatically. Never send my certificate to any page.
  app.on('select-client-certificate', (e, wc, _url, _list, done) => {
    if (!pageOf(wc)) return
    e.preventDefault()
    done()
  })

  // Sites that ask for a password (HTTP auth). If unanswered, Electron cancels the request.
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
    // Keeps images of other sites embedded in the page from asking for a password.
    if (!details.isRequestForNavigation && from !== origin(wc.getURL())) return
    const asked = openAsk(
      p,
      { kind: 'auth', from, ...(details.firstAuthAttempt ? {} : { retry: true as const }) },
      (a) => (a.ok ? done(a.user ?? '', a.password ?? '') : done()),
      `${from} ${auth.scheme} ${auth.realm}`,
    )
    if (asked) e.preventDefault()
  })

  /** Shows the page's dialog. If something else is being asked or it was dismissed, does not show it and returns false. */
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
  /** alert, confirm, prompt. Electron's dialogs block the whole app and do not support prompt, so they are shown over the page. */
  const takeDialogs = (p: Page) => {
    // Not a public event. A test checks it when Electron is upgraded.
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
        // State which frame asked, so another site embedded in the page cannot pose as this site.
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
  /** The Pitter screen can place only my pages and pages of spaces I took over. */
  const placeable = (pageId: unknown) => {
    const p = typeof pageId === 'string' ? pages.get(pageId) : undefined
    return p && byUser(p) && !lent.has(p.id) && !p.view.webContents.isDestroyed() ? p : undefined
  }

  /** Transparent window that holds agent pages. A window that is not shown does not send frames (stage 0). */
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
      // A remote screen can be taller than this Mac's screen.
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
      // The Pitter screen (a dialog's input, for example) takes over the input the page was receiving.
      const wc = p.view.webContents
      const focused = !wc.isDestroyed() && wc.isFocused()
      w.contentView.removeChildView(p.view)
      if (focused) w.webContents.focus()
    }
    if (staged(p) && pages.has(p.id)) toStage(p)
  }
  /** Sets the size of a page in the transparent window. Parts outside the window are not painted, so the window is resized too. */
  const fit = (p: Page) => {
    const size = sizes.get(p.id) ?? (p.owner === 'agent' ? sizes.get(p.spaceId) : undefined) ?? BROWSER_AGENT_SIZE
    const all = [BROWSER_AGENT_SIZE, ...sizes.values()]
    agentStage().setContentSize(Math.max(...all.map((s) => s.width)), Math.max(...all.map((s) => s.height)))
    p.view.setBounds({ x: 0, y: 0, ...size })
  }
  /** Puts a page in the transparent window. */
  const toStage = (p: Page) => {
    p.view.setBorderRadius(0)
    fit(p)
    agentStage().contentView.addChildView(p.view)
  }

  /** Removes it from the transparent window. Hides the window when no page is left. */
  const offStage = (p: Page) => {
    if (!stage || stage.isDestroyed()) return
    stage.contentView.removeChildView(p.view)
    // Hide and reuse it instead of destroying it. Destroying the window while a page closes can rarely hit a Chromium check and crash the app.
    if (![...pages.values()].some((x) => x !== p && staged(x))) stage.hide()
  }

  /** Removes it from the list and clears its place. */
  /** Returns whether this page was destroyed. After sleeping and reopening quickly there is a new page with the same id, so the id alone is not enough. */
  const forget = (p: Page): boolean => {
    if (pages.get(p.id) !== p) return false
    settle(p, { ok: false })
    p.passkeys?.forget()
    pages.delete(p.id)
    ext.gone(p.id)
    void docks.drop(p.id)
    detach(p)
    if (staged(p)) offStage(p)
    sizes.delete(p.id)
    if (p.owner === 'user') lent.delete(p.id)
    return true
  }

  const origin = (url: string) => URL.parse(url)?.origin ?? ''
  const recent = (p: Page) => Date.now() - p.input.at < GESTURE_MS

  /** A page the user can see and answer. Permissions and opening other apps belong to this computer, so they are denied without asking the phone. */
  const seen = (p: Page) => p.placed || lent.has(p.id)
  /** Asks over the page and waits for the answer. Waits its turn if something else is being asked, and does not ask if the document changes meanwhile. */
  const askOver = async (p: Page, view: NewAsk): Promise<AskAnswer> => {
    const { doc } = p
    while (p.ask) await new Promise<void>((r) => p.turns.push(r))
    if (p.doc !== doc || !seen(p)) return { ok: false }
    return new Promise((done) => openAsk(p, view, done) || done({ ok: false }))
  }

  /**
   * Permissions are asked only while the page is visible and remembered per site and kind.
   * The service stores answers for my tabs. Answers for agent spaces are kept here only until the app quits.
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
    // When the same question overlaps, share the answer to the first one shown.
    const key = keyOf(p.spaceId, from, open.join('+'))
    let pending = asking.get(key)
    if (!pending) {
      pending = askOver(p, { kind: 'permission', from, what: open })
        .then(({ ok, always }) => {
          // Just closing it is not remembered, so it is asked again next time.
          if (ok || always) remember(p.spaceId, from, open, ok)
          return ok
        })
        .finally(() => asking.delete(key))
      asking.set(key, pending)
    }
    return pending
  }

  /** Even if allowed for the site, it cannot be used if macOS blocks this app. */
  const bySystem = async (kinds: string[]) => {
    for (const k of kinds) if (!(await opts.systemMedia.ask(k))) return false
    return true
  }
  const askMedia = async (p: Page, kinds: string[], from: string) => (await ask(p, kinds, from)) && bySystem(kinds)

  /** A request from a page an agent is using. Pauses the space and asks with an approval card. Unanswered ones are not remembered. */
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

  /** Opening other apps is remembered per app once the user chooses. Asked only after a user press, and only one at a time. */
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

  /** When a security key holds several accounts, lets the user choose. If none is chosen, cancels the request. */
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

  /** Electron's value without the app name. */
  const agent = withoutApp(app.userAgentFallback)
  const mode = () => events?.identity() ?? 'native'
  const docSession = (): Session => {
    const known = sessions.get(DOCS)
    if (known) return known.ses
    const ses = session.fromPartition('pitter-docs')
    sessions.set(DOCS, { ses, items: new Set() })
    ses.setUserAgent(baseAgent(agent, mode()))
    // Also send connections opened ahead without a request (preconnect) and WebRTC TCP to a place where nobody listens.
    void ses.setProxy({ mode: 'fixed_servers', proxyRules: '127.0.0.1:9', proxyBypassRules: '<-loopback>' })
    // Block everything first and then open the way to read files, so a document cannot send out the files it read.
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
    // Without `persist:` it stays in memory only. login encrypts and stores my logins separately (design section 7.4).
    // Only profiles with extensions on are kept on disk. Electron does not run extensions in a memory session.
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
      // The extension's handler runs first and sets the name and location. The location is the one the user chose in the save dialog.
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
   * Only requests to localhost go to that device; the rest leave directly from this computer.
   * `<-loopback>` takes loopback and link-local back out of `*`, and the last two restore link-local (same as orca).
   */
  const takeRoute = async (ses: Session, via: string): Promise<RouteProxy> => {
    if (!events) throw new Error('Not connected yet.')
    const route = await events.route(via)
    await ses.setProxy({
      mode: 'fixed_servers',
      proxyRules: `http://127.0.0.1:${route.port}`,
      proxyBypassRules: '*,<-loopback>,169.254.0.0/16,fe80::/10',
    })
    await ses.closeAllConnections()
    await signIn(ses, route)
    proxies.set(ses, route)
    // A failure raised by the proxy itself reaches the page as a dropped request, not a response.
    ses.webRequest.onHeadersReceived((d, done) => {
      const failed = Object.entries(d.responseHeaders ?? {}).find(([k]) => k.toLowerCase() === ROUTE_HEADER)
      const p = failed && d.resourceType === 'mainFrame' && pageOf(d.webContents ?? null)
      if (p) p.unrouted = failed[1][0] as RouteFailure
      done({ cancel: !!failed })
    })
    return route
  }
  /** Puts the proxy password into the session. If the request does not go through the proxy, a different response comes and this fails. */
  const signIn = (ses: Session, route: RouteProxy) =>
    new Promise<void>((resolve, reject) => {
      const req = net.request({ url: `http://127.0.0.1:${route.port}/`, session: ses })
      req.on('login', (auth, done) => (isRoute(auth, route) ? done(route.user, route.password) : done()))
      req.on('response', (r) => {
        r.on('data', () => {})
        if (r.statusCode === 204) resolve()
        else reject(new Error(`Could not open the route to the device: ${r.statusCode}`))
      })
      req.on('error', reject)
      req.end()
    })
  const isRoute = (auth: { isProxy: boolean; host: string; port: number }, route: RouteProxy | undefined) =>
    auth.isProxy && auth.host === '127.0.0.1' && auth.port === route?.port
  /** For each place cookies are kept, the device whose localhost it opens. */
  const vias = new Map<string, string>()
  const routes = new Map<string, Promise<RouteProxy>>()
  const proxies = new WeakMap<Session, RouteProxy>()
  /** If the page could not open because of the route to another device, the reason. */
  const unrouted = (p: Page, code: number): RouteFailure | undefined => {
    const why = p.unrouted
    delete p.unrouted
    const route = proxies.get(p.view.webContents.session)
    return route && code === TUNNEL_FAILED ? (route.failed() ?? 'refused') : why
  }
  /** Every place one profile uses: this computer's, and the separate one for each device. */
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

  /** One file per place my logins are kept. The default profile is 'me'. */
  const logins = new Map<string, LoginStore & { storage: Login['storage'] }>()
  const states = new Map<string, 'locked' | 'off'>()
  /** Records the localStorage of one of my tabs. If it does not answer in time, the earlier value is kept. */
  const note = async (p: Page, limitMs: number) => {
    const wc = p.view.webContents
    const from = wc.isDestroyed() || p.jar === DOCS ? '' : origin(wc.getURL())
    // Asked of a page that is loading, this waits until loading ends, and quitting the app then would never finish.
    if (!/^https?:/.test(from) || wc.isLoadingMainFrame()) return
    let limit: NodeJS.Timeout | undefined
    const raw: unknown = await Promise.race([
      wc.executeJavaScriptInIsolatedWorld(999, [{ code: READ_STORAGE }]).catch(() => undefined),
      new Promise((r) => (limit = setTimeout(() => r(undefined), limitMs))),
    ])
    clearTimeout(limit)
    // If it navigated while reading, the value belongs to another site.
    if (raw !== undefined && !wc.isDestroyed() && origin(wc.getURL()) === from)
      loginOf(p.jar).storage[from] = entriesOf(raw)
  }
  /** Logins to save may have changed. Agent spaces and previews are not saved. */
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
        // If one was opened and used first, that one is newer.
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
    // The id becomes a file name.
    jarOf: (profile) => (profile === DEFAULT_PROFILE ? ME : /^[\w-]+$/.test(profile) ? jarOf(profile) : undefined),
    offers: opts.passwordOffers,
    unfilled: opts.passwordUnfilled,
  })

  /** The profile that uses a cookie store. None for those connected to another device, previews, and agents. */
  const profileOf = (jar: string): string | undefined =>
    !isMine(jar) || jar.includes(AT) ? undefined : jar === ME ? DEFAULT_PROFILE : jar.slice(ME.length + 1)
  const jarBy = (profile: string) => jarOf(profile === DEFAULT_PROFILE ? undefined : profile)
  /**
   * Turning extensions on or off switches the session between disk and memory. Logins are moved and tabs are put to sleep.
   * The screen wakes the tab being viewed right away; the others come back with their history when viewed.
   */
  const move = async (profile: string, swap: () => Promise<void>): Promise<void> => {
    const jar = jarBy(profile)
    if (held.has(jar)) throw new Error('The previous one has not finished yet.')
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
  /** For each place whose session is being switched, the pages to open when done. Opening one midway crashes the renderer. */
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
      if (!events) throw new Error('Not connected yet.')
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
  /** Side panel opened by an extension. Created when the screen first reports its bounds. */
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
          // Attach the preload to inner frames too. Login forms are often iframes from another site. Node stays off.
          nodeIntegrationInSubFrames: true,
          // Keeps pages that open or navigate in the background from taking my input focus.
          focusOnNavigation: false,
          ...(p.owner === 'agent' ? { backgroundThrottling: false } : { safeDialogs: true }),
        },
      })
    const profile = profileOf(p.jar)
    const extended = profile !== undefined && ext.partitionOf(profile) !== undefined
    const view = extended ? ext.make(ses, make) : make()
    view.setBackgroundColor('#ffffff')
    // Corners of the page area from section 4.3 of the design draft.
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
      // Alert dialogs are answered over CDP, not shown on the user's screen. Without this, Electron opens a window.
      view.webContents.removeAllListeners('-run-dialog')
      view.webContents.debugger.attach('1.3')
      // Keep the user from hearing sound from a page that is not visible.
      view.webContents.setAudioMuted(!taken.has(p.spaceId))
      toStage(page)
    } else {
      takeDialogs(page)
      if (p.jar === DOCS) shutIn(page)
      else
        page.hideLogins = passwords.attach({
          id: p.id,
          jar: baseOf(p.jar),
          away: p.jar.includes(AT),
          wc: view.webContents,
          placed: () => page.placed,
          bounds: () => view.getBounds(),
        }).hide
    }
    watch(page)
    if (extended) ext.opened(p.id, profile, view.webContents)
    return page
  }

  /** Keeps a previewed document from reaching outside. Only for web links the user clicked, shows the address and asks. */
  const shutIn = (p: Page) => {
    const wc = p.view.webContents
    // WebRTC does not pass through the place that blocks requests.
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    const leave = (e: { preventDefault(): void }, url: string) => {
      // The origin of every non-web address is 'null', so compare by name.
      if (url.startsWith(`${DOC_SCHEME}://${URL.parse(wc.getURL())?.host}/`)) return
      e.preventDefault()
      void askLeave(p, url)
    }
    wc.on('will-navigate', (e, url) => leave(e, url))
    wc.on('will-redirect', (e, url) => leave(e, url))
  }
  const askLeave = async (p: Page, url: string) => {
    if (!/^https?:/.test(url) || !recent(p) || !seen(p)) return
    const { ok } = await askOver(p, { kind: 'link', from: p.view.webContents.getURL(), url })
    if (ok) events?.openFrom(p.id, { url }, false)
  }

  const watch = (p: Page) => {
    const wc = p.view.webContents
    // After navigating to an address, remember its origin.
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
      // The current tab an extension sees is the page in use among those side by side.
      if (profileOf(p.jar)) ext.active(p.id)
    })
    wc.on('before-mouse-event', (e, m) => {
      onInput(m.type)
      if (!byUser(p) || !p.placed) return
      // Side buttons. Not in Electron's types, but they arrive as 'back' and 'forward'.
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
    // Keeps late events from an old page that is closing from overwriting the state of a page reopened with the same id.
    const tell = (patch: Parameters<BrowserHostEvents['state']>[1]) => {
      if (pages.get(p.id) === p) events?.state(p.id, patch)
    }
    // Do not overwrite an address that failed to open with the address at the time of stopping.
    let failed = false
    const report = () => {
      if (wc.isDestroyed() || failed || p.blank) return
      tell({
        url: wc.getURL() || 'about:blank',
        // For a blank page without a title, the address is given as the title.
        title: wc.getTitle() === 'about:blank' ? '' : wc.getTitle(),
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward(),
      })
    }
    // Dropping a file the page does not take makes it navigate to that file. Do not turn the page being viewed into a blocked screen.
    wc.on('will-navigate', (e, url) => url.startsWith('file:') && e.preventDefault())
    wc.on('did-start-loading', () => tell({ loading: true }))
    // If the navigation ended as a download or was cancelled, return to the original address. The event for the previous load ending can arrive
    // after a new navigation starts, so check a moment later that it really stopped before reporting.
    wc.on('did-stop-loading', () => {
      touch(p)
      setTimeout(() => {
        if (wc.isDestroyed() || wc.isLoading()) return
        // Report the real address first, so an address that never finished opening is not left in the history.
        report()
        tell({ loading: false })
      }, 30)
    })
    wc.on('did-start-navigation', (d) => {
      if (!d.isMainFrame || d.isSameDocument) return
      failed = false
      // Navigation from the address bar was done by the user.
      if (!d.initiator) delete p.quiet
      if (p.ask?.view.kind === 'auth') settle(p, { ok: false })
      if (p.owner === 'user') {
        opts.hover(p.id, '')
        // Switch to the site's color scheme before the new document is painted.
        look(p, d.url, events?.displayOf(d.url).scheme)
      }
      tell({ error: null })
    })
    wc.on('did-navigate', (_e, url) => {
      if (!p.blank || url === 'about:blank') return
      // Do not go back to the blank page shown first.
      delete p.blank
      wc.navigationHistory.clear()
    })
    // The document that showed the dialog is gone.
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
      // Close a frozen agent page so the action waiting on it fails right away.
      if (p.owner === 'agent' && d.reason !== 'clean-exit') {
        const gone = forget(p)
        wc.close()
        if (gone) events?.closed(p.id)
      } else if (d.reason !== 'clean-exit')
        tell({ loading: false, error: { code: d.exitCode, text: `renderer ${d.reason}` } })
    })
    // Pages that prevent leaving: my tabs ask, agent pages just leave.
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
      // My tabs open one only after a press, and one per press. Keeps ads from filling the tabs.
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
        // By default, closing the opening tab closes the new window too. Keep it, like ordinary browsers.
        outlivesOpener: true,
        // The webContents created by Electron must be used as is for the opener to stay connected (login popups).
        createWindow: (o) => {
          const made = (o as { webContents?: WebContents }).webContents
          const child = add({ id, spaceId: p.spaceId, owner: p.owner, jar: p.jar }, made)
          if (!made) void child.view.webContents.loadURL(url || 'about:blank').catch(() => {})
          events?.opened(id)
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
    // The field to receive it is on the Pitter screen.
    opts.window()?.webContents.focus()
    opts.command(key)
  }

  /** Copy pressed without selected text is taken as picking an element to copy (same as orca). With selected text, the page copies it. */
  const copyKey = async (p: Page) => {
    const wc = p.view.webContents
    const frame = wc.focusedFrame ?? wc.mainFrame
    const empty: unknown = await frame.executeJavaScript(NOTHING_TO_COPY).catch(() => false)
    if (empty === true && p.placed && !wc.isDestroyed()) opts.command('copy')
  }
  /** Without to, it toggles. For my tabs it opens in the pane, for pages of a taken-over space in a separate window. */
  const openDevTools = async (p: Page, to?: 'dock' | 'window' | 'close') => {
    const wc = p.view.webContents
    to ??= docks.isOpen(p.id, wc) ? 'close' : 'dock'
    if (to === 'close') return docks.close(p.id, wc)
    return to === 'dock' && p.owner === 'user' ? docks.open(p.id, wc) : docks.detach(p.id, wc)
  }

  /** Matches the page bounds and the emulated size. */
  const lay = (p: Page) => {
    if (!p.area || p.full || lent.has(p.id)) return
    const view = viewOf(p.emulation.view)
    p.view.setBounds(view ? fitView(view, p.area) : p.area)
    p.hideLogins?.()
  }
  const emulate = (p: Page) => {
    lay(p)
    // While an element is being picked, the picker is attached. This is called again when it ends.
    if (inspecting.has(p.id) && !lent.has(p.id)) return
    // On the phone it is shown at the phone's size. Something else is attached, so do not detach.
    const now = lent.has(p.id) ? { ...p.emulation, view: undefined } : p.emulation
    void applyEmulation(p.view, now, p.area, lent.has(p.id)).catch((e: unknown) => {
      if (pages.get(p.id) === p) console.error('[pitter] Could not apply screen emulation', e)
    })
  }
  const inspecting = new Set<string>()
  /** Pages being detached. */
  const releasing = new Map<string, Promise<void>>()
  /** Applies the color scheme and browser info for the address. */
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
  const fetchIcon = async (url: string, jar: string, login: boolean) => {
    await routes.get(jar)
    const r = await sessionOf(jar, 'user').fetch(url, {
      signal: AbortSignal.timeout(ICON_MS),
      ...(login ? {} : { credentials: 'omit' }),
    })
    const type = r.headers.get('content-type')?.split(';')[0]?.trim() ?? ''
    if (!r.ok || !/^image\/[a-z0-9.+-]+$/i.test(type) || Number(r.headers.get('content-length') ?? 0) > ICON_MAX) {
      await r.body?.cancel().catch(() => {})
      return undefined
    }
    const data = new Uint8Array(await r.arrayBuffer())
    return data.length && data.length <= ICON_MAX ? { type, data } : undefined
  }

  /** The match count arrives in several parts. Returns the last one. */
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
      // In Electron, findNext: true starts a new search and false moves to the next match of the current one.
      const id = wc.findInPage(a.text, { forward: !a.back, findNext: !a.next })
    })

  /** Deletes the cookies sent to this page and the data stored for this origin. */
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
    // Keeps the user from being trapped by a page that keeps showing dialogs after cancelling. Pressing again lifts it.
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
    // Agent pages have the agent's CDP attached and set their size separately.
    if (p.owner !== 'user') return
    p.emulation.view = id ?? undefined
    emulate(p)
    look(p, p.view.webContents.getURL(), p.emulation.scheme)
    events?.state(p.id, { view: id })
  }

  /** Converts bounds sent by the screen to window coordinates. null if hidden and without size, undefined if the value is unusable. */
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
    // With split tab groups, several pages are placed together. An agent space has one tab, so only one of its pages is visible.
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

  /** There is typed text, a submitted form, a question waiting for an answer, or an address to continue to. */
  const unfinished = (p: Page) => p.dirty === true || p.post === true || p.ask !== undefined || p.next !== undefined

  /** Whether unloading the tab would lose something. false only when it certainly would not. */
  const inUse = async (p: Page): Promise<boolean> => {
    const wc = p.view.webContents
    const now = () =>
      pages.get(p.id) !== p ||
      wc.isDestroyed() ||
      p.owner !== 'user' ||
      seen(p) ||
      unfinished(p) ||
      events?.linked(p.id) === true ||
      inspecting.has(p.id) ||
      wc.isLoading() ||
      wc.isCurrentlyAudible() ||
      wc.isBeingCaptured() ||
      docks.isOpen(p.id, wc) ||
      Date.now() - (p.quietAt ?? 0) < RECENT_AUDIO_MS ||
      !/^https?:/.test(wc.getURL()) ||
      // A site that sends notifications from the background.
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
    // A tab still in use starts counting from zero again.
    if (await inUse(p)) {
      if (p.dirty || p.placed) p.hidden = 0
      return
    }
    await note(p, CLOSE_READ_MS)
    if (pages.get(p.id) !== p || p.placed) return
    sleep(p)
  }
  /** Destroys the page and keeps only its back and forward history. */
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
      p.hidden = seen(p) ? 0 : p.hidden + minutes
      if (p.owner === 'user' && !seen(p)) hidden.set(p.id, p.hidden)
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
  // Timers stop while the computer sleeps, so only awake time is counted.
  setInterval(() => void tick(), 60_000).unref()

  /** Opens an address. My tabs open it after saved logins are restored. */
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
      // If the address changed while waiting, open only the new one.
      if (p.next !== url) return false
      delete p.next
      return true
    }
    // Opening before the proxy is set would open this computer's localhost.
    void Promise.resolve(routes.get(p.jar))
      .then(() => loginOf(p.jar).ready())
      // Electron drops requests that start loading before all extensions are on.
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
    // Do not load an empty new tab. A late about:blank would overwrite the address just typed and also stay in the back history.
    if (owner === 'user' && url === 'about:blank') return events?.state(pageId, { loading: false })
    if (owner === 'user') return go(p, url)
    // A page that has never opened a document does not answer CDP commands (stage 2 test). Show a blank page first so it is not
    // tied up by an address whose server does not answer. Failure is reported through did-fail-load.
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
      // Delete agent downloads left by an earlier run that ended abnormally. Leave those of a second running app alone.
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
            if (why && why !== 'Print job canceled') console.error(`[pitter] Could not print: ${why}`)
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
      // The profile that visited a history entry is unknown. Do not send logins.
      const jar = at ? jarOf(at.profile, at.via) : ME
      const key = `${at ? jar : ''} ${url}`
      let icon = icons.get(key)
      if (!icon) {
        icons.set(key, (icon = fetchIcon(url, jar, !!at)))
        // What was not downloaded is downloaded again next time.
        icon.then((x) => x ?? icons.delete(key)).catch(() => icons.delete(key))
        if (icons.size > ICONS_KEPT) icons.delete(icons.keys().next().value!)
      }
      return icon
    },
    clearData: async (profile) => {
      const clear = async (jar: string) => {
        // For devices not opened this time there is only a file.
        if (jar.includes(AT) && !sessions.has(jar)) return rmSync(loginFile(jar), { force: true })
        const login = loginOf(jar)
        await login.ready()
        login.storage = {}
        visited(jar).clear()
        const ses = sessionOf(jar, 'user')
        const kept = ext.originsOf(profileOf(jar))
        await Promise.all([
          // Extension storage and registrations are not site data.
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
      // Insert even while saved logins are being restored. Restoring does not overwrite existing cookies.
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
      // Record localStorage before closing. Do not wait for a frozen page.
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
        sizes.delete(p.id)
        if (who !== 'user') {
          settle(p, { ok: false })
          detach(p)
        }
        if (!p.placed) fit(p)
        // A navigation the server has not answered yet holds up CDP commands too. Stop it and return to the blank page.
        if (who === 'agent' && p.blank) {
          delete p.blank
          p.view.webContents.stop()
        }
        p.view.webContents.setAudioMuted(who !== 'user')
      }
    },
    lend: (pageId, on) => {
      const p = pages.get(pageId)
      const wc = live(pageId)
      if (!p || !wc || p.owner !== 'user' || on === lent.has(pageId)) return
      wc.setBackgroundThrottling(!on)
      if (on) {
        void docks.close(pageId, wc)
        delete p.full
        // Keeps sound of a page viewed on the phone from playing on this computer.
        lent.set(pageId, wc.isAudioMuted())
        wc.setAudioMuted(true)
        if (p.placed) detach(p)
        else toStage(p)
      } else {
        wc.setAudioMuted(lent.get(pageId) === true)
        offStage(p)
        lent.delete(pageId)
        sizes.delete(pageId)
        p.view.setBorderRadius(8)
      }
      emulate(p)
    },
    resize: (id, size) => {
      if (size) sizes.set(id, size)
      else sizes.delete(id)
      for (const p of pages.values())
        if (
          (p.id === id || (p.owner === 'agent' && p.spaceId === id)) &&
          staged(p) &&
          !p.placed &&
          !p.view.webContents.isDestroyed()
        )
          fit(p)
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
      // Dialogs that take text (prompt) are not supported, as in Electron.
      return d.type !== 'prompt' && response === 0
    },
    copyLogin: async (from, to, site) => {
      const open = (id: string) => sessionOf(id, id === ME ? 'user' : 'agent')
      const login = loginOf(ME)
      // Nothing is saved before restoring, so open it first when moving to my browser too.
      await login.ready()
      if (from === 'me' && login.locked)
        throw new Error('Saved logins could not be opened yet. Answer the dialog on the Mac, then approve again.')
      const { count, storage: copied } = await copySite(open(from), open(to), site, [...visited(from)])
      if (to === 'me') {
        // Make origins that my tabs have not opened yet get saved too.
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
      if (p?.owner !== 'agent') throw new Error(`Not an agent page: ${pageId}`)
      await p.ready
      return cdpOf(p.view)
    },
    inspect: async (pageId) => {
      // If the previous user is about to detach, attach anew after it does.
      await releasing.get(pageId)
      const p = pages.get(pageId)
      const wc = p?.owner === 'user' ? live(pageId) : undefined
      if (!wc) throw new Error(`Not my page: ${pageId}`)
      const { debugger: dbg } = wc
      // If something is already attached, such as developer tools, it fails here.
      if (!dbg.isAttached()) dbg.attach('1.3')
      inspecting.add(pageId)
      const cdp = { ...cdpOf(p!.view), loaded: () => loadedOf(wc) }
      const hands = {
        pressed: () => {
          p!.input = { at: Date.now(), popup: false }
          delete p!.quiet
        },
        typed: () => void (p!.dirty = true),
      }
      return {
        cdp: lent.has(pageId) ? remoteHands(cdp, hands) : cdp,
        // This is easily called right when the last reply arrives. Detaching while Electron delivers an event crashes the app, so detach after delivery.
        done: () => {
          const work = new Promise<void>((ok) => setImmediate(ok)).then(() => {
            inspecting.delete(pageId)
            if (releasing.get(pageId) === work) releasing.delete(pageId)
            if (!isOpen(p!.view, wc)) return
            // Clear the settings left by picking, and reattach if something was being emulated.
            if (dbg.isAttached()) dbg.detach()
            emulate(p!)
          })
          releasing.set(pageId, work)
        },
      }
    },
    holdMouse: (pageId, keys) => {
      const p = pages.get(pageId)
      const wc = live(pageId)
      if (!p || !wc) throw new Error(`Page not found: ${pageId}`)
      return holdMouse({ wc, view: p.view, window: opts.window }, keys)
    },
    focus: (pageId) => live(pageId)?.focus(),
    shot: async (pageId, rect) => {
      const p = pages.get(pageId)
      const wc = live(pageId)
      if (!p?.placed || !wc) return ''
      // The renderer's animation frame and the update of the composited screen happen at different times.
      // The first capture may still hold the previous screen, so read only one pixel, discard it, and wait for a repaint.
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
