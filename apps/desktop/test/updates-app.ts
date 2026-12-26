// A small app that updates.test.ts launches in real Electron. Checks from outside whether the server in the main process answers.
import { app, BrowserWindow, dialog, session, shell } from 'electron'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { defaultDesktopOptions } from '@pitter/protocol'
import { releases } from '../src/release.js'
import { createUpdates } from '../src/updates.js'

const state = {
  asked: 0,
  answers: [] as number[],
  told: [] as string[],
  opened: 0,
  received: 0,
  news: null as unknown,
  visible: false,
}
let clicked = () => {}
let win: BrowserWindow | undefined
let accept: 'hide' | 'stay' | undefined
let mode: 'notify' | 'auto' = 'notify'
let raised = 0
let saved = ''
app.setPath('userData', process.env.PITTER_USER_DATA!)
app.setPath('downloads', process.env.PITTER_USER_DATA!)
app.on('window-all-closed', () => {})

// Answers that there is a new version for this computer, in place of a signed release.
const name = process.platform === 'win32' ? 'pitter-win-x64.exe' : 'pitter-mac-arm64.dmg'
const asset = {
  name,
  state: 'uploaded',
  // The value of 'abc' served below.
  digest: 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  browser_download_url: `${releases}/download/v99.0.0/${name}`,
}
globalThis.fetch = async () => Response.json({ tag_name: 'v99.0.0', draft: false, prerelease: false, assets: [asset] })

shell.showItemInFolder = () => void state.opened++
shell.openPath = async () => (state.opened++, '')

// Shows real dialogs, but records how many times it asked and what was answered.
const real = dialog.showMessageBox.bind(dialog) as (...a: unknown[]) => Promise<Electron.MessageBoxReturnValue>
dialog.showMessageBox = (async (...a: unknown[]) => {
  state.asked++
  // Acts as if download was chosen, and hides or keeps the window right after.
  if (accept) {
    if (accept === 'hide') win?.hide()
    accept = undefined
    return { response: 0, checkboxChecked: false }
  }
  const r = await real(...a)
  state.answers.push(r.response)
  return r
}) as typeof dialog.showMessageBox

function open() {
  raised++
  if (!win) {
    win = new BrowserWindow({ width: 320, height: 240, show: false })
    win.on('closed', () => (win = undefined))
  }
  if (win.isMinimized()) win.restore()
  win.showInactive()
  return win
}

void app.whenReady().then(() => {
  const release = session.fromPartition('pitter-release')
  // Acts as if 'abc' was downloaded without going to the network.
  release.downloadURL = (url) => {
    const item = {
      getURLChain: () => [url],
      setSavePath: (path: string) => (state.received++, (saved = path), writeFileSync(path, 'abc')),
      once: (_: 'done', cb: (e: unknown, state: string) => void) => void setTimeout(cb, 50, {}, 'completed'),
      cancel: () => {},
    }
    release.emit('will-download', {}, item)
  }
  const check = createUpdates({
    ko: true,
    options: () => ({ ...defaultDesktopOptions, automaticUpdateMode: mode }),
    window: open,
    current: () => win,
    tell: (title, _body, onClick) => {
      state.told.push(title)
      clicked = onClick
    },
    changed: (news) => (state.news = news),
  })
  const actions = new Map<string, () => unknown>([
    ['/auto', () => void check(false)],
    ['/manual', () => void check(true)],
    ['/click', () => clicked()],
    ['/open', () => void open()],
    ['/minimize', () => win?.minimize()],
    ['/hide', () => win?.hide()],
    ['/close', () => win?.close()],
    ['/destroy', () => win?.destroy()],
    ['/accept-hide', () => (accept = 'hide')],
    ['/accept-stay', () => (accept = 'stay')],
    ['/mode-auto', () => (mode = 'auto')],
    ['/spoil', () => writeFileSync(saved, 'changed')],
    ['/quit', () => app.quit()],
  ])
  const server = createServer((req, res) => {
    const answer = JSON.stringify({ ...state, raised, visible: !!win?.isVisible() })
    const path = req.url ?? ''
    if (!actions.has(path)) return void res.end(answer)
    const act = actions.get(path)!
    // Acts after sending the reply. This request finishes even if a dialog blocks the main thread.
    res.end(answer, () => setImmediate(() => act()))
  }).listen(0, '127.0.0.1', () => {
    const address = server.address()
    if (address && typeof address === 'object') console.log(`port=${address.port}`)
  })
})
