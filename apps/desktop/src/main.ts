// krill 데스크톱 앱. main 안에서 krill 서버를 띄우고 창 하나로 화면을 연다.
import { startKrillServer, type KrillServer } from '@krill/server'
import { app, BrowserWindow, ipcMain, Menu, Notification, powerSaveBlocker, screen, shell } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCaffeinate } from './caffeinate.js'
import { CAFFEINATE_GET, CAFFEINATE_SET, COMMAND_CHANNEL, type DesktopCommand } from './commands.js'
import { buildMenu } from './menu.js'
import { desktopAlerts } from './notify.js'
import { createTray, type TrayHost } from './tray.js'
import { loadState, MIN_SIZE, restoreState, saveState } from './window-state.js'

const here = fileURLToPath(new URL('.', import.meta.url))
// 시험은 임시 사용자 데이터 폴더를 쓴다(설치본 데이터를 건드리지 않음).
if (process.env.KRILL_USER_DATA) app.setPath('userData', process.env.KRILL_USER_DATA)
const hidden = process.env.KRILL_TEST_HIDDEN === '1'
app.setName('krill')

if (!app.requestSingleInstanceLock()) app.quit()

let server: KrillServer | undefined
let win: BrowserWindow | undefined
let quitting = false
const sessionToken = randomBytes(32).toString('hex')
const ko = () => app.getLocale().startsWith('ko')
const stateFile = () => join(app.getPath('userData'), 'window-state.json')
const webRoot = () => (app.isPackaged ? join(process.resourcesPath, 'web') : join(here, '../../web/dist'))
const asset = (name: string) =>
  app.isPackaged ? join(process.resourcesPath, 'assets', name) : join(here, '../assets', name)

const send = (cmd: DesktopCommand) => {
  if (!win) return showWindow()
  win.webContents.send(COMMAND_CHANNEL, cmd)
}

function showWindow(): void {
  if (win) {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    return
  }
  if (!server) return
  const restored = restoreState(
    loadState(stateFile()),
    screen.getAllDisplays().map((d) => d.workArea),
  )
  const w = new BrowserWindow({
    ...restored.bounds,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    title: 'krill',
    backgroundColor: '#0E0F12',
    webPreferences: {
      preload: join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [`--krill-token=${sessionToken}`, `--krill-version=${app.getVersion()}`],
    },
  })
  win = w
  const origin = new URL(server.url).origin
  // krill 화면 밖으로 이동하지 않는다. 바깥 링크는 기본 브라우저로 연다.
  w.webContents.on('will-navigate', (e, url) => {
    if (new URL(url).origin !== origin) e.preventDefault()
  })
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  w.once('ready-to-show', () => {
    if (restored.maximized) w.maximize()
    if (!hidden) w.show()
  })
  w.on('close', () => {
    saveState(stateFile(), { ...w.getNormalBounds(), maximized: w.isMaximized() })
  })
  w.on('closed', () => {
    win = undefined
    // 창이 없으면 Dock에서 빼고 메뉴 막대에만 남는다.
    if (!quitting) app.dock?.hide()
  })
  if (!hidden) void app.dock?.show()
  void w.loadURL(`${server.url}/`)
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
  void s.close().finally(() => app.quit())
})

void app.whenReady().then(async () => {
  server = await startKrillServer({
    dataDir: app.getPath('userData'),
    sessionToken,
    webRoot: webRoot(),
    alertLang: () => (ko() ? 'ko' : 'en'),
    onAlert: desktopAlerts({
      focused: () => !!win && win.isVisible() && win.isFocused(),
      show: (n, onClick) => {
        if (!Notification.isSupported()) return
        const note = new Notification({ title: n.title, body: n.body })
        note.on('click', onClick)
        note.show()
      },
      open: showWindow,
    }),
  })
  const caffeinateFile = join(app.getPath('userData'), 'caffeinate.json')
  const caffeinate = createCaffeinate({
    blocker: powerSaveBlocker,
    load: () => {
      try {
        return (JSON.parse(readFileSync(caffeinateFile, 'utf8')) as { on?: boolean }).on
      } catch {
        return undefined
      }
    },
    save: (on) => writeFileSync(caffeinateFile, JSON.stringify({ on })),
  })
  ipcMain.handle(CAFFEINATE_GET, () => caffeinate.get())
  ipcMain.handle(CAFFEINATE_SET, (_e, on: unknown) => caffeinate.set(on === true))
  Menu.setApplicationMenu(buildMenu(send, ko()))
  createTray({
    iconPath: asset('trayTemplate.png'),
    ko: ko(),
    open: showWindow,
    quit: () => app.quit(),
    hosts: trayHosts,
  })
  showWindow()
})
