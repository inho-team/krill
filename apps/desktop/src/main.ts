import { desktopOptions } from './desktop-options.js'
import { bindTabSwitch } from './tab-switch.js'
import { desktopNetwork } from './network.js'
// Pitter 데스크톱 앱. main 안에서 Pitter 서버를 띄우고 창 하나로 화면을 연다.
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
  powerSaveBlocker,
  protocol,
  safeStorage,
  screen,
  shell,
} from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBrowserHost } from './browser-host.js'
import { listenBrowser } from './browser-ipc.js'
import { createCaffeinate, readAwake } from './caffeinate.js'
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
  CAFFEINATE_GET,
  CAFFEINATE_SET,
  COMMAND_CHANNEL,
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
import { moveKeys } from './move-keys.js'
import { keyName, macOldKeys, oldNames, withOldKeys } from './old-key.js'
import { touchId } from './passwords/owner.js'
import { startUpdates } from './updates.js'
import { guardLeave } from './leave.js'
import { APP_TITLE, buildMenu } from './menu.js'
import { scrcpyJarPath } from './scrcpy-jar.js'
import { videoEnginePath } from './video-engine.js'
import { desktopAlerts } from './notify.js'
import { createTray, type TrayHost } from './tray.js'
import { tellTrackpad, watchTrackpad } from './swipe/trackpad.js'
import { systemMedia } from './system-media.js'
import { followBackground, loadState, MIN_SIZE, restoreState, saveState } from './window-state.js'

const here = fileURLToPath(new URL('.', import.meta.url))
// 옛 이름의 환경 변수도 받는다. 못 읽으면 격리해 띄운 앱이 설치본의 데이터를 연다.
for (const [k, v] of Object.entries(process.env))
  if (k.startsWith('KRILL_')) process.env[`PITTER_${k.slice('KRILL_'.length)}`] ??= v
// 시험은 임시 사용자 데이터 폴더를 쓴다(설치본 데이터를 건드리지 않음).
const ownData = process.env.PITTER_USER_DATA
const ko = () => (app.getLocale() || app.getPreferredSystemLanguages()[0] || '').startsWith('ko')
const hidden = isHidden(process.env, app.isPackaged)
// macOS의 safeStorage는 앱 이름으로 키체인 항목을 고른다. 별도 시험 빌드는 설치본의 키를 열지 않는다.
// 화면에 보이는 이름은 APP_TITLE과 Info.plist가 정한다.
const macBuild = process.platform === 'darwin' && app.isPackaged
const isolatedMacBuild = macBuild && !!ownData
app.setName(macBuild ? keyName(process.execPath, isolatedMacBuild) : APP_TITLE)
app.setPath('userData', ownData ?? join(app.getPath('appData'), APP_TITLE))
app.setAboutPanelOptions({ applicationName: APP_TITLE })
if (process.platform === 'win32') app.setAppUserModelId(WINDOWS_APP_ID)

// 잠금이 새 폴더에 파일을 만들기 전에, 이름이 krill일 때의 데이터를 복사한다.
if (!ownData) {
  let result: ReturnType<typeof copyOldData> | 'failed'
  try {
    result = copyOldData(join(app.getPath('appData'), 'krill'), app.getPath('userData'))
  } catch (e) {
    console.error('[pitter] 옛 데이터를 복사하지 못했다', (e as NodeJS.ErrnoException).code)
    result = 'failed'
  }
  // 빈 상태로 시작하면 설정이 사라진 것처럼 보이고 다음에도 복사하지 않는다. 알리고 끝낸다.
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

// 준비되기 전에만 등록할 수 있다. 파일은 미리보기 세션에서만 읽힌다.
protocol.registerSchemesAsPrivileged([
  { scheme: DOC_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  // 확장 프로그램의 워커가 orca의 묶음에 말을 거는 주소. 이름과 값은 orca의 browser-extension-api-scheme.ts 그대로다.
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
// 원격 모드(Windows): 서버 없이 맥북 Pitter의 외부 주소에 붙는다(설계 3절, 서버는 맥북).
const desktop = desktopOptions(join(app.getPath('userData'), 'desktop-options.json'))
const remote = isRemoteMode(process.platform, process.env)
const network = remote ? undefined : desktopNetwork(join(app.getPath('userData'), 'network.json'), app.commandLine)
const remoteFile = () => join(app.getPath('userData'), 'remote.json')
let remoteUrl: string | undefined
/** 시험이 이 맥의 실제 브라우저를 읽지 않게 한다. */
const browsersHome = hidden ? join(app.getPath('userData'), 'home') : homedir()
const connectPage = (q?: Record<string, string>) => {
  const u = pathToFileURL(asset('connect.html'))
  for (const [k, v] of Object.entries(q ?? {})) u.searchParams.set(k, v)
  return u.toString()
}
const testCipher = Number(process.env.PITTER_TEST_CIPHER ?? 0)
/**
 * 내 로그인을 암호화하는 키는 키체인에 Pitter 전용으로 둔다. 설치한 앱에서만 쓴다.
 * 개발 실행이 같은 이름의 키를 만들면 설치한 앱이 그 키를 열 때마다 확인 창이 뜬다.
 */
const stored: Cipher = {
  seal: (text) => safeStorage.encryptStringAsync(text),
  open: async (data) => (await safeStorage.decryptStringAsync(data)).result,
}
// 격리한 빌드는 설치본의 이전 키도 열지 않는다.
const oldKeys = macBuild ? macOldKeys(oldNames(process.execPath, isolatedMacBuild), process.execPath) : undefined
const keychain: Cipher | undefined = app.isPackaged
  ? oldKeys
    ? withOldKeys(stored, oldKeys)
    : stored
  : testCipher && hidden
    ? // 시험은 키체인 대신 글자를 뒤집기만 한다. 값은 여는 데 걸리는 시간(ms)이다.
      {
        seal: async (text) => Buffer.from(text).map((b) => b ^ 0x5a) as Buffer,
        open: async (data) => {
          await new Promise((r) => setTimeout(r, testCipher))
          return Buffer.from(data.map((b) => b ^ 0x5a)).toString()
        },
      }
    : undefined
/** 답을 기다리는 키체인 작업의 수. 앱을 새로 설치하면 macOS가 확인 창을 띄우고 답할 때까지 붙잡는다. */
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
      // 시험이 사용자의 지문을 묻지 않게 한다.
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

/** 원격 모드: 연결 화면으로 돌아가 주소를 다시 받는다. */
function changeServer(): void {
  showWindow()
  leave?.load(connectPage())
}

const send = (cmd: DesktopCommand) => {
  if (!win) return showWindow()
  // 브라우저 페이지를 보다가 부른 명령도 이어지는 입력(주소, Esc)은 Pitter 화면이 받는다.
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
    // 제목 줄 없이 화면의 탭 줄(40px)이 창의 맨 위가 된다. 창 단추가 차지하는 자리는 CSS env(titlebar-area-*)로 온다.
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 16, y: 13 },
    // Windows 단추: 바탕은 화면이 비치고, 기호는 밝은 테마와 어두운 테마에서 모두 보이는 회색이다.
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
  // Pitter 화면 밖으로 이동하지 않는다. 바깥 링크는 기본 브라우저로 연다.
  w.webContents.on('will-navigate', (e, url) => {
    if (new URL(url).origin !== origin()) e.preventDefault()
  })
  // 채팅 그림은 격리된 틀(srcdoc)에 뜬다. 틀은 띄운 문서에 머물고 어디로도 가지 않는다.
  w.webContents.on('will-frame-navigate', (e) => {
    if (!e.isMainFrame && !/^about:(srcdoc|blank)(#|$)/.test(e.url)) e.preventDefault()
  })
  if (remote)
    // 맥북 Pitter에 닿지 않으면 연결 화면으로 돌아가 이유를 보인다.
    w.webContents.on('did-fail-load', (_e, code, _desc, url, isMain) => {
      if (!isMain || code === -3 || !remoteUrl || !sameOrigin(url, remoteUrl)) return
      void w.loadURL(connectPage({ error: 'unreachable', url: remoteUrl }))
    })
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // 화면이 다시 읽히면 놓아 둔 브라우저 페이지를 뗀다. 새 화면이 자리를 다시 알린다.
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
  // Windows 종료·로그오프에서는 before-quit이 오지 않는다. 닫기를 숨기기로 막지 않게 한다.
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
    // 원격 모드는 창을 숨기기만 한다(화면이 살아 있어야 알림을 받는다). 끝내기는 트레이·메뉴.
    if (remote && !quitting) {
      e.preventDefault()
      w.hide()
      return
    }
    leave?.closing()
    // 페이지를 창에서 떼어 창과 함께 사라지지 않게 한다.
    browser?.detachAll()
  })
  w.on('closed', () => {
    win = undefined
    leave = undefined
    // 창이 없으면 Dock에서 빼고 메뉴 막대에만 남는다.
    if (!quitting && (remote || desktop.get().showMenuBarIcon)) app.dock?.hide()
  })
  if (!hidden) void app.dock?.show()
  void w.loadURL(remote ? (remoteUrl ? `${remoteUrl}/` : connectPage()) : `${server!.url}/`)
}

async function trayHosts(): Promise<TrayHost[]> {
  if (!server) return []
  const res = await fetch(`${server.url}/api/v1/hosts`, { headers: { authorization: `Bearer ${sessionToken}` } })
  return (await res.json()) as TrayHost[]
}

app.on('second-instance', () => showWindow())
app.on('activate', () => showWindow())
// 창을 모두 닫아도 끝내지 않는다(트레이 상주).
app.on('window-all-closed', () => {})
app.on('before-quit', () => {
  quitting = true
})
app.on('will-quit', (e) => {
  if (!server) return
  e.preventDefault()
  const s = server
  server = undefined
  // 서버가 바로 닫히면 Electron이 아직 첫 종료를 처리하는 중이라 다시 부른 quit이 무시된다. 한 박자 늦춘다.
  // 페이지를 닫기 전에 내 로그인을 저장한다.
  void Promise.resolve(browser?.flush())
    .catch(() => {})
    .then(() => s.close())
    .finally(() => setTimeout(() => app.quit(), 0))
})

// Electron은 키체인 작업이 끝날 때까지 프로세스를 남긴다. 정리를 모두 마친 뒤이므로 답을 기다리지 않고 끝낸다.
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
  const caffeinateFile = join(app.getPath('userData'), 'caffeinate.json')
  const caffeinate = createCaffeinate({
    blocker: powerSaveBlocker,
    load: () => {
      try {
        return JSON.parse(readFileSync(caffeinateFile, 'utf8')) as unknown
      } catch {
        return undefined
      }
    },
    save: (s) => writeFileSync(caffeinateFile, JSON.stringify(s)),
  })
  server = await startPitterServer({
    calendar,
    dataDir: app.getPath('userData'),
    sessionToken,
    webRoot: webRoot(),
    daemonFile: daemonFile(),
    // 시험 실행이 이 맥의 tailscale 설정이나 설치한 앱의 외부 포트를 건드리지 않게 한다.
    ...(hidden ? { tailscale: null, externalPort: 0, cloudflarePort: 0, browsersHome } : {}),
    scrcpyJarPath: scrcpyJarPath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, here }),
    cliBundle: app.isPackaged ? join(process.resourcesPath, 'cli') : join(here, 'cli'),
    // build.mjs가 main.mjs 옆에 놓는다.
    sceneKit: join(here, 'scene'),
    videoEngine: videoEnginePath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, here }),
    knowledge: {
      ...knowledgeParts(here),
      // 시험 실행은 사용자의 지식 폴더를 열지 않는다.
      dir: hidden ? join(app.getPath('userData'), 'knowledge') : defaultKnowledgeDir(),
    },
    ...(cipher ? { secrets: cipher } : {}),
    alertLang: () => (ko() ? 'ko' : 'en'),
    onAlert: alerts,
    onLocalWork: (n) => caffeinate.working(n),
    // 폰에서도 절전 방지를 보고 바꾼다.
    awake: { get: () => caffeinate.get(), set: (s) => caffeinate.set(s) },
    ...(browser ? { browser } : {}),
  })
  // 이전 판이 열 수 있는 키를 없앤다. 확인 창이 뜨면 답할 때까지 걸리므로 기다리지 않는다.
  if (cipher && oldKeys)
    void ask(moveKeys({ dir: app.getPath('userData'), cipher, old: oldKeys, secrets: server.resealSecrets }))
      .then((r) => r !== 'none' && console.log(`[pitter] 키체인 항목 옮기기: ${r}`))
      .catch(() => console.error('[pitter] 키체인 항목을 옮기지 못했다. 다음에 켤 때 다시 한다'))
  // Pitter 서버 화면의 메인 프레임에서 온 것만 받는다(다른 출처·하위 프레임·브라우저 페이지는 거절).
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
  // 에이전트 공간을 여는 명령은 2단계에서 생긴다. 시험 창에서만 서비스를 꺼내 확인한다.
  if (hidden)
    Object.assign(globalThis, {
      pitterBrowser: server.browser,
      pitterBrowserHost: browser,
      pitterTrackpad: tellTrackpad,
      pitterAgents: server.browserAgents,
    })
  ipcMain.handle(NETWORK_GET, (e) => (fromPitter(e) ? network?.get() : undefined))
  ipcMain.handle(NETWORK_SET, (e, value: unknown) => (fromPitter(e) ? network?.save(value) : undefined))
  ipcMain.handle(CAFFEINATE_GET, (e) => (fromPitter(e) ? caffeinate.get() : undefined))
  ipcMain.handle(CAFFEINATE_SET, (e, raw: unknown) => {
    if (!fromPitter(e)) return undefined
    const s = readAwake(raw)
    return s ? caffeinate.set(s) : caffeinate.get()
  })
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

/** 원격 모드 시작: 저장한 주소(또는 시험용 PITTER_REMOTE_URL)로 창을 연다. */
function startRemote(update?: () => void): void {
  const preset = process.env.PITTER_REMOTE_URL ? normalizeServerUrl(process.env.PITTER_REMOTE_URL) : undefined
  remoteUrl = preset && 'url' in preset ? preset.url : loadRemote(remoteFile())
  // 연결 화면 IPC는 앱에 든 연결 화면에서 온 것만 받는다.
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
    // 맥북 Pitter 화면만 알림을 띄울 수 있다.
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
    // Windows 작업 표시줄은 macOS template 이미지(검정)를 바꿔 칠하지 않으므로 색 있는 마크를 쓴다.
    iconPath: asset(process.platform === 'win32' ? 'tray.png' : 'trayTemplate.png'),
    ko: ko(),
    open: showWindow,
    quit: () => app.quit(),
    changeServer,
  })
  showWindow()
}
