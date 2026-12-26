// updates.test.ts가 실제 Electron으로 띄우는 작은 앱. 메인 프로세스의 서버가 답하는지 밖에서 본다.
import { app, BrowserWindow, dialog } from 'electron'
import { createServer } from 'node:http'
import { defaultDesktopOptions } from '@pitter/protocol'
import { releases } from '../src/release.js'
import { createUpdates } from '../src/updates.js'

const state = { asked: 0, answers: [] as number[], told: [] as string[], visible: false }
let clicked = () => {}
app.setPath('userData', process.env.PITTER_USER_DATA!)
app.on('window-all-closed', () => {})

// 서명한 릴리스 대신 이 컴퓨터에 맞는 새 버전이 있다고 답한다.
const name = process.platform === 'win32' ? 'pitter-win-x64.exe' : 'pitter-mac-arm64.dmg'
const asset = {
  name,
  state: 'uploaded',
  digest: `sha256:${'a'.repeat(64)}`,
  browser_download_url: `${releases}/download/v99.0.0/${name}`,
}
globalThis.fetch = async () => Response.json({ tag_name: 'v99.0.0', draft: false, prerelease: false, assets: [asset] })

// 실제 창을 띄우되 몇 번 물었고 무엇이라 답했는지 적는다.
const real = dialog.showMessageBox.bind(dialog) as (...a: unknown[]) => Promise<Electron.MessageBoxReturnValue>
dialog.showMessageBox = (async (...a: unknown[]) => {
  state.asked++
  const r = await real(...a)
  state.answers.push(r.response)
  return r
}) as typeof dialog.showMessageBox

let win: BrowserWindow | undefined
function open() {
  if (!win) {
    win = new BrowserWindow({ width: 320, height: 240, show: false })
    win.on('closed', () => (win = undefined))
  }
  if (win.isMinimized()) win.restore()
  win.showInactive()
  return win
}

void app.whenReady().then(() => {
  const check = createUpdates({
    ko: true,
    options: () => defaultDesktopOptions,
    window: open,
    tell: (title, _body, onClick) => {
      state.told.push(title)
      clicked = onClick
    },
  })
  const actions = new Map<string, () => void>([
    ['/auto', () => void check(false)],
    ['/manual', () => void check(true)],
    ['/click', () => clicked()],
    ['/open', () => void open()],
    ['/minimize', () => win?.minimize()],
    ['/hide', () => win?.hide()],
    ['/close', () => win?.close()],
    ['/quit', () => app.quit()],
  ])
  const server = createServer((req, res) => {
    const answer = JSON.stringify({ ...state, visible: !!win?.isVisible() })
    const path = req.url ?? ''
    if (!actions.has(path)) return void res.end(answer)
    const act = actions.get(path)!
    // 답을 보낸 뒤에 움직인다. 창이 메인 스레드를 막아도 이 요청은 끝난다.
    res.end(answer, () => setImmediate(() => act()))
  }).listen(0, '127.0.0.1', () => {
    const address = server.address()
    if (address && typeof address === 'object') console.log(`port=${address.port}`)
  })
})
