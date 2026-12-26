import { desktopOptions } from './desktop-options.js'
import { bindTabSwitch } from './tab-switch.js'
import { desktopNetwork } from './network.js'
// Pitter desktop app. Runs the Pitter server inside main and shows the screen in one window.
import { googleAuth } from './google-auth.js'
import { DOC_SCHEME } from '@pitter/protocol'
import { defaultKnowledgeDir, GoogleCalendar, startPitterServer, type PitterServer } from '@pitter/server'
import {
  app,
  dialog,
  BrowserWindow,
  ipcMain,
  Menu,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  protocol,
  screen,
  shell,
} from 'electron'
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBrowserHost } from './browser-host.js'
import { listenBrowser } from './browser-ipc.js'
import { awakeFile, createCaffeinate } from './caffeinate.js'
import { listenCaffeinate } from './caffeinate-ipc.js'
import type { Cipher } from './login-store.js'
import {
  EXTENSION_SHOW,
  PASSWORD_OFFERS,
  PASSWORD_UNFILLED,
  BROWSER_HOVER,
  NETWORK_GET,
  NETWORK_SET,
  DESKTOP_GET,
  DESKTOP_PATCH,
  UPDATE_NOW,
  BROWSER_FOCUS,
  COMMAND_CHANNEL,
  MAIL_LINK,
  NOTIFY_CHANNEL,
  REMOTE_CONNECT,
  REMOTE_GET,
  TOKEN_GET,
  type DesktopCommand,
} from './commands.js'
import {
  WINDOWS_APP_ID,
  isFileOf,
  isRemoteMode,
  loadRemote,
  normalizeServerUrl,
  sameOrigin,
  saveRemote,
} from './remote.js'
import { pathToFileURL } from 'node:url'
import { copyOldData } from './old-data.js'
import { knowledgeParts } from './knowledge-reader.js'
import { isHidden } from './hidden.js'
import { mailLink } from './mail-link.js'
import { createKeychain } from './keychain.js'
import { keyName } from './old-key.js'
import { touchId } from './passwords/owner.js'
import { startUpdates } from './updates.js'
import { guardLeave } from './leave.js'
import { APP_TITLE, buildMenu } from './menu.js'
import { captureMenus } from './menu-list.js'
import { scrcpyJarPath } from './scrcpy-jar.js'
import { videoEnginePath } from './video-engine.js'
import { desktopAlerts } from './notify.js'
import { createTray, type TrayHost } from './tray.js'
import { tellTrackpad, watchTrackpad } from './swipe/trackpad.js'
import { systemMedia } from './system-media.js'
import { followBackground, loadState, MIN_SIZE, restoreState, saveState } from './window-state.js'

const here = fileURLToPath(new URL('.', import.meta.url))
// Also accepts environment variables under the old name. If they were missed, an app launched isolated would open the installed app's data.
for (const [k, v] of Object.entries(process.env))
  if (k.startsWith('KRILL_')) process.env[`PITTER_${k.slice('KRILL_'.length)}`] ??= v
// Tests use a temporary user data folder (the installed app's data is not touched).
const ownData = process.env.PITTER_USER_DATA
const ko = () => (app.getLocale() || app.getPreferredSystemLanguages()[0] || '').startsWith('ko')
const hidden = isHidden(process.env, app.isPackaged)
// On macOS, safeStorage picks the keychain item by app name. A separate test build does not open the installed app's key.
// The name on screen comes from APP_TITLE and Info.plist.
const macBuild = process.platform === 'darwin' && app.isPackaged
const isolatedMacBuild = macBuild && !!ownData
app.setName(macBuild ? keyName(process.execPath, isolatedMacBuild) : APP_TITLE)
app.setPath('userData', ownData ?? join(app.getPath('appData'), APP_TITLE))
app.setAboutPanelOptions({ applicationName: APP_TITLE })
if (process.platform === 'win32') app.setAppUserModelId(WINDOWS_APP_ID)

// Copy the data from when it was named krill before the lock creates files in the new folder.
if (!ownData) {
  let result: ReturnType<typeof copyOldData> | 'failed'
  try {
    result = copyOldData(join(app.getPath('appData'), 'krill'), app.getPath('userData'))
  } catch (e) {
    console.error('[pitter] Could not copy the old data', (e as NodeJS.ErrnoException).code)
    result = 'failed'
  }
  // Starting empty would look like the settings were lost, and the data would not be copied next time either. Tell the user and quit.
  if (result === 'running' || result === 'failed') {
    dialog.showErrorBox(
      ko() ? '이전 버전의 데이터를 가져오지 못했습니다' : 'Could not import data from the previous version',
      result === 'running'
        ? ko()
          ? '이전 버전의 Pitter가 켜져 있습니다. 메뉴 막대에서 종료한 뒤 다시 여세요.'
          : 'The previous version of Pitter is still running. Quit it from the menu bar, then open Pitter again.'
        : ko()
          ? '이전 버전이 켜져 있으면 종료하고, 디스크 여유 공간을 확인한 뒤 다시 여세요. 기존 데이터는 그대로 있습니다.'
          : 'Quit the previous version if it is running, check free disk space, then open Pitter again. Your existing data is unchanged.',
    )
    process.exit(1)
  }
}

if (!app.requestSingleInstanceLock()) app.quit()

// Can be registered only before the app is ready. Files can be read only in the preview session.
protocol.registerSchemesAsPrivileged([
  { scheme: DOC_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  // Address that extension workers use to talk to orca's bundle. The name and values are exactly those in orca's browser-extension-api-scheme.ts.
  {
    scheme: 'orca-extension-api',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      allowServiceWorkers: true,
    },
  },
])

let server: PitterServer | undefined
let win: BrowserWindow | undefined
let quitting = false
let leave: ReturnType<typeof guardLeave> | undefined
const sessionToken = randomBytes(32).toString('hex')
const stateFile = () => join(app.getPath('userData'), 'window-state.json')
const webRoot = () => (app.isPackaged ? join(process.resourcesPath, 'web') : join(here, '../../web/dist'))
const daemonFile = () => join(app.isPackaged ? process.resourcesPath : here, 'daemon', 'daemon.mjs')
const asset = (name: string) =>
  app.isPackaged ? join(process.resourcesPath, 'assets', name) : join(here, '../assets', name)
// Remote mode (Windows): connects to the external address of Pitter on the local Mac without a server (design section 3, the server is on the local Mac).
const desktop = desktopOptions(join(app.getPath('userData'), 'desktop-options.json'))
const remote = isRemoteMode(process.platform, process.env)
const network = remote ? undefined : desktopNetwork(join(app.getPath('userData'), 'network.json'), app.commandLine)
const remoteFile = () => join(app.getPath('userData'), 'remote.json')
let remoteUrl: string | undefined
/** Keeps tests from reading the real browsers on this Mac. */
const browsersHome = hidden ? join(app.getPath('userData'), 'home') : homedir()
const connectPage = (q?: Record<string, string>) => {
  const u = pathToFileURL(asset('connect.html'))
  for (const [k, v] of Object.entries(q ?? {})) u.searchParams.set(k, v)
  return u.toString()
}
const testCipher = Number(process.env.PITTER_TEST_CIPHER ?? 0)
/**
 * The key that encrypts my logins is kept in the keychain just for Pitter. Used only by the installed app.
 * If a development run created a key with the same name, the installed app would show a dialog every time it opens that key.
 */
const packed = app.isPackaged ? createKeychain({ mac: macBuild, isolated: isolatedMacBuild }) : undefined
const keychain: Cipher | undefined = packed
  ? packed.cipher
  : testCipher && hidden
    ? // Tests only reverse the characters instead of using the keychain. The value is how long opening takes (ms).
      {
        seal: async (text) => Buffer.from(text).map((b) => b ^ 0x5a) as Buffer,
        open: async (data) => {
          await new Promise((r) => setTimeout(r, testCipher))
          return Buffer.from(data.map((b) => b ^ 0x5a)).toString()
        },
      }
    : undefined
/** Number of keychain operations waiting for an answer. After a new install, macOS shows a dialog and holds them until it is answered. */
let asking = 0
const ask = <T>(work: Promise<T>) => {
  asking++
  return work.finally(() => asking--)
}
const cipher: Cipher | undefined = keychain && {
  seal: (text) => ask(keychain.seal(text)),
  open: (data) => ask(keychain.open(data)),
}
if (!remote) watchTrackpad(join(app.isPackaged ? process.resourcesPath : join(here, 'native'), 'trackpad.node'))
const browser = remote
  ? undefined
  : createBrowserHost({
      window: () => win,
      focused: (pageId, spaceId) => win?.webContents.send(BROWSER_FOCUS, pageId, spaceId),
      downloadsDir: join(app.getPath('userData'), 'browser-downloads'),
      ko,
      command: (key) => send(`browser-${key}`),
      hover: (pageId, url) => win?.webContents.send(BROWSER_HOVER, pageId, url),
      search: () => server?.browser.search ?? 'google',
      preload: join(here, 'browser-preload.cjs'),
      passkeyPreload: join(here, 'passkey-preload.cjs'),
      systemMedia: hidden ? { has: () => true, ask: () => Promise.resolve(true) } : systemMedia,
      loginFile: join(app.getPath('userData'), 'browser-login'),
      cipher,
      passwordFile: join(app.getPath('userData'), 'browser-passwords'),
      // Keeps tests from asking for the user's fingerprint.
      owner: hidden ? { check: async () => 'none', confirm: async () => true } : touchId(),
      passwordOffers: (all) => win?.webContents.send(PASSWORD_OFFERS, all),
      passwordUnfilled: (pageId) => win?.webContents.send(PASSWORD_UNFILLED, pageId),
      extensions: {
        files: here,
        dir: app.getPath('userData'),
        quiet: hidden,
        home: browsersHome,
        show: (pageId) => win?.webContents.send(EXTENSION_SHOW, pageId),
      },
    })
const alerts = desktopAlerts({
  focused: () => !!win && win.isVisible() && win.isFocused(),
  show: (n, onClick) => {
    if (!Notification.isSupported()) return
    const note = new Notification({ title: n.title, body: n.body })
    note.on('click', onClick)
    note.show()
  },
  open: () => showWindow(),
})

/** Remote mode: returns to the connection screen to take the address again. */
function changeServer(): void {
  showWindow()
  leave?.load(connectPage())
}

const send = (cmd: DesktopCommand) => {
  if (!win) return showWindow()
  // Even for a command called while viewing a browser page, the Pitter screen takes the input that follows (address, Esc).
  if (cmd !== 'reload') win.webContents.focus()
  win.webContents.send(COMMAND_CHANNEL, cmd)
}

function showWindow(): void {
  if (win) {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    return
  }
  if (!server && !remote) return
  const restored = restoreState(
    loadState(stateFile()),
    screen.getAllDisplays().map((d) => d.workArea),
  )
  const w = new BrowserWindow({
    ...restored.bounds,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    title: APP_TITLE,
    // Without a title bar, the screen's tab bar (40px) is the top of the window. The space taken by the window buttons comes from CSS env(titlebar-area-*).
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 16, y: 13 },
    // Windows buttons: the background shows the screen through, and the symbols are a gray visible in both light and dark themes.
    titleBarOverlay: { color: '#00000000', symbolColor: '#858a94', height: 40 },
    backgroundColor: restored.background,
    webPreferences: {
      preload: join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: remote
        ? ['--pitter-remote=1', `--pitter-version=${app.getVersion()}`]
        : [`--pitter-version=${app.getVersion()}`],
    },
  })
  bindTabSwitch(w.webContents, () => w.webContents)
  const background = followBackground(w, restored.background)
  win = w
  browser?.windowMade(w)
  const origin = () => (remote ? (remoteUrl ? new URL(remoteUrl).origin : '') : new URL(server!.url).origin)
  // Never navigate away from the Pitter screen. Outside links open in the default browser.
  w.webContents.on('will-navigate', (e, url) => {
    if (new URL(url).origin !== origin()) e.preventDefault()
  })
  // Chat visuals appear in an isolated frame (srcdoc). The frame stays on the document it was given and goes nowhere.
  w.webContents.on('will-frame-navigate', (e) => {
    if (!e.isMainFrame && !/^about:(srcdoc|blank)(#|$)/.test(e.url)) e.preventDefault()
  })
  if (remote)
    // If Pitter on the local Mac cannot be reached, return to the connection screen and show why.
    w.webContents.on('did-fail-load', (_e, code, _desc, url, isMain) => {
      if (!isMain || code === -3 || !remoteUrl || !sameOrigin(url, remoteUrl)) return
      void w.loadURL(connectPage({ error: 'unreachable', url: remoteUrl }))
    })
  w.webContents.setWindowOpenHandler(({ url }) => {
    const mail = remote ? undefined : mailLink(url)
    if (mail) w.webContents.send(MAIL_LINK, mail)
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // When the screen reloads, detach the placed browser pages. The new screen reports their bounds again.
  w.webContents.on('did-start-navigation', (d) => {
    if (d.isMainFrame && !d.isSameDocument) browser?.detachAll()
  })
  leave = guardLeave(w, {
    ko,
    quitting: () => quitting,
    stay: () => void (quitting = false),
    quit: () => app.quit(),
    show: () => void (hidden || showWindow()),
  })
  w.once('ready-to-show', () => {
    if (restored.maximized) w.maximize()
    if (!hidden) w.show()
  })
  // On a Windows shutdown or logoff, before-quit does not come. Keep close from being turned into hide.
  w.on('session-end', () => {
    quitting = true
  })
  w.on('close', (e) => {
    saveState(stateFile(), { ...w.getNormalBounds(), maximized: w.isMaximized(), background: background() })
    if (!quitting && process.platform !== 'darwin' && !desktop.get().minimizeToTrayOnClose) {
      quitting = true
      e.preventDefault()
      setImmediate(() => app.quit())
      return
    }
    // Remote mode only hides the window (the screen must stay alive to receive notifications). Quit from the tray or menu.
    if (remote && !quitting) {
      e.preventDefault()
      w.hide()
      return
    }
    leave?.closing()
    // Detach the pages from the window so they do not disappear with it.
    browser?.detachAll()
  })
  w.on('closed', () => {
    win = undefined
    leave = undefined
    // Without a window, leave the Dock and stay only in the menu bar.
    if (!quitting && (remote || desktop.get().showMenuBarIcon)) app.dock?.hide()
  })
  if (!hidden) void app.dock?.show()
  void w.loadURL(remote ? (remoteUrl ? `${remoteUrl}/` : connectPage()) : `${server!.url}/`)
}

async function trayHosts(): Promise<TrayHost[]> {
  if (!server) return []
  const res = await fetch(`${server.url}/api/v1/hosts`, {
    signal: AbortSignal.timeout(5000),
    headers: { authorization: `Bearer ${sessionToken}` },
  })
  return (await res.json()) as TrayHost[]
}

app.on('second-instance', () => showWindow())
app.on('activate', () => showWindow())
// Closing all windows does not quit (the app stays in the tray).
app.on('window-all-closed', () => {})
app.on('before-quit', () => {
  quitting = true
})
app.on('will-quit', (e) => {
  if (!server) return
  e.preventDefault()
  const s = server
  server = undefined
  // If the server closes right away, Electron is still handling the first quit and ignores the second call. Delay it by one step.
  // Save my logins before closing the pages.
  void Promise.resolve(browser?.flush())
    .catch(() => {})
    .then(() => s.close())
    .finally(() => setTimeout(() => app.quit(), 0))
})

// Electron keeps the process until keychain operations end. All cleanup is done by now, so exit without waiting for an answer.
app.on('quit', () => {
  if (asking) process.kill(process.pid, 'SIGKILL')
})

void app.whenReady().then(async () => {
  const update = app.isPackaged && !hidden ? startUpdates(ko(), desktop.get, showWindow, () => win) : undefined
  if (remote) return startRemote(update)
  const calendar = new GoogleCalendar(
    googleAuth({
      file: join(app.getPath('userData'), 'google-calendar.enc'),
      cipher: app.isPackaged ? cipher : undefined,
      open: (url) => shell.openExternal(url),
      ko,
      credentials: async () => {
        const file =
          process.env.PITTER_GOOGLE_CLIENT_FILE ??
          (
            await dialog.showOpenDialog({
              title: ko()
                ? 'Google 데스크톱 OAuth 클라이언트 파일을 선택하세요.'
                : 'Choose a Google desktop OAuth client file',
              properties: ['openFile'],
              filters: [{ name: 'Google OAuth', extensions: ['json'] }],
            })
          ).filePaths[0]
        if (!file) throw new Error('Canceled')
        return JSON.parse(readFileSync(file, 'utf8')).installed
      },
    }),
  )
  const caffeinate = createCaffeinate({
    blocker: powerSaveBlocker,
    ...awakeFile(join(app.getPath('userData'), 'caffeinate.json')),
  })
  server = await startPitterServer({
    calendar,
    dataDir: app.getPath('userData'),
    // A hidden test instance must not touch the real bot folders.
    botsDir: join(browsersHome, '.pitter', 'bots'),
    sessionToken,
    webRoot: webRoot(),
    daemonFile: daemonFile(),
    // Keeps test runs from touching this Mac's tailscale settings or the installed app's external port.
    ...(hidden ? { tailscale: null, externalPort: 0, cloudflarePort: 0, browsersHome } : {}),
    scrcpyJarPath: scrcpyJarPath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, here }),
    cliBundle: app.isPackaged ? join(process.resourcesPath, 'cli') : join(here, 'cli'),
    // build.mjs puts it next to main.mjs.
    sceneKit: join(here, 'scene'),
    videoEngine: videoEnginePath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, here }),
    knowledge: {
      ...knowledgeParts(here),
      // Test runs do not open the user's knowledge folder.
      dir: hidden ? join(app.getPath('userData'), 'knowledge') : defaultKnowledgeDir(),
    },
    ...(cipher ? { secrets: cipher } : {}),
    // build.mjs puts it next to main.mjs.
    mail: { cleaner: { worker: join(here, 'mail/clean-worker.mjs') } },
    alertLang: () => (ko() ? 'ko' : 'en'),
    onAlert: alerts,
    onLocalWork: (n) => caffeinate.working(n),
    // Sleep prevention can be viewed and changed from the phone too.
    awake: { get: () => caffeinate.get(), set: (s) => caffeinate.set(s) },
    menus: captureMenus(!!update),
    ...(browser ? { browser } : {}),
  })
  // Not awaited, because it lasts until the user answers if macOS asks for confirmation.
  if (cipher && packed?.move) void ask(packed.move(app.getPath('userData'), cipher, server.resealSecrets))
  // Accepts only requests from the main frame of the Pitter server screen (other origins, subframes and browser pages are rejected).
  const fromPitter = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => {
    const frame = e.senderFrame
    return (
      !!server &&
      !!frame &&
      e.sender === win?.webContents &&
      frame === e.sender.mainFrame &&
      URL.parse(frame.url)?.origin === new URL(server.url).origin
    )
  }
  ipcMain.on(TOKEN_GET, (e) => {
    e.returnValue = fromPitter(e) ? sessionToken : ''
  })
  listenBrowser(browser, fromPitter)
  powerMonitor.on('resume', () => server?.wake())
  // The command that opens agent spaces arrives in stage 2. Only test windows take out the service to check it.
  if (hidden)
    Object.assign(globalThis, {
      pitterBrowser: server.browser,
      pitterBrowserHost: browser,
      pitterTrackpad: tellTrackpad,
      pitterAgents: server.browserAgents,
    })
  ipcMain.handle(NETWORK_GET, (e) => (fromPitter(e) ? network?.get() : undefined))
  ipcMain.handle(NETWORK_SET, (e, value: unknown) => (fromPitter(e) ? network?.save(value) : undefined))
  listenCaffeinate(ipcMain, fromPitter, caffeinate)
  Menu.setApplicationMenu(buildMenu(send, ko(), { browser: true, update }))
  let tray: ReturnType<typeof createTray> | undefined
  function syncTray() {
    if (process.platform === 'darwin' && !desktop.get().showMenuBarIcon) {
      tray?.destroy()
      tray = undefined
      if (!hidden) void app.dock?.show()
      return
    }
    tray ??= createTray({
      update,
      iconPath: asset('trayTemplate.png'),
      ko: ko(),
      open: showWindow,
      quit: () => app.quit(),
      hosts: trayHosts,
    })
  }
  syncTray()
  const state = () => ({ options: desktop.get(), canCheck: !!update, update: update?.news() })
  ipcMain.handle(DESKTOP_GET, (e) => (fromPitter(e) ? state() : null))
  ipcMain.handle(DESKTOP_PATCH, (e, patch: unknown) => {
    if (!fromPitter(e)) return null
    desktop.save(patch)
    syncTray()
    return state()
  })
  ipcMain.handle(UPDATE_NOW, (e) => {
    if (!fromPitter(e) || !update) return false
    update()
    return true
  })
  showWindow()
})

/** Starts remote mode: opens a window at the saved address (or PITTER_REMOTE_URL for tests). */
function startRemote(update?: () => void): void {
  const preset = process.env.PITTER_REMOTE_URL ? normalizeServerUrl(process.env.PITTER_REMOTE_URL) : undefined
  remoteUrl = preset && 'url' in preset ? preset.url : loadRemote(remoteFile())
  // The connection screen IPC accepts only requests from the connection screen in the app.
  const fromConnect = (e: Electron.IpcMainInvokeEvent) => isFileOf(e.senderFrame?.url, connectPage())
  ipcMain.handle(REMOTE_GET, (e) => (fromConnect(e) ? remoteUrl : undefined))
  ipcMain.handle(REMOTE_CONNECT, (e, input: unknown) => {
    if (!fromConnect(e)) return 'invalid'
    const n = normalizeServerUrl(String(input))
    if ('error' in n) return n.error
    remoteUrl = n.url
    saveRemote(remoteFile(), remoteUrl)
    void win?.loadURL(n.pairCode ? `${remoteUrl}/pair?code=${n.pairCode}` : `${remoteUrl}/`)
    return undefined
  })
  ipcMain.on(NOTIFY_CHANNEL, (e, n: { title: string; body: string; tag: string }) => {
    // Only the screen of Pitter on the local Mac may show notifications.
    if (!remoteUrl || !sameOrigin(e.senderFrame?.url, remoteUrl)) return
    alerts({ title: String(n.title), body: String(n.body), tag: String(n.tag) })
  })
  Menu.setApplicationMenu(
    buildMenu(send, ko(), {
      changeServer,
      update,
      ...(process.platform !== 'darwin'
        ? {
            trayOnClose: {
              checked: desktop.get().minimizeToTrayOnClose,
              set: (checked: boolean) => desktop.save({ minimizeToTrayOnClose: checked }),
            },
          }
        : {}),
    }),
  )
  createTray({
    update,
    // The Windows taskbar does not recolor macOS template images (black), so use the colored mark.
    iconPath: asset(process.platform === 'win32' ? 'tray.png' : 'trayTemplate.png'),
    ko: ko(),
    open: showWindow,
    quit: () => app.quit(),
    changeServer,
  })
  showWindow()
}
