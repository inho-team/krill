import { app, BrowserWindow, Menu, type BaseWindow, type MenuItemConstructorOptions } from 'electron'
import type { DesktopCommand } from './commands.js'

const reloadWindow = (w: BaseWindow | undefined) => {
  if (w instanceof BrowserWindow) w.reload()
}

/** 앱 메뉴. ⌃` 는 화면이 직접 받는다(메뉴 단축키로 잡으면 화면 keydown까지 안 간다). */
export function buildMenu(
  send: (cmd: DesktopCommand) => void,
  ko: boolean,
  opts: {
    update?: (() => void) | undefined
    changeServer?: () => void
    /** 브라우저 탭이 있는 앱(맥)인지. */
    browser?: boolean
  } = {},
): Menu {
  const { changeServer, browser } = opts
  const L = (k: string, e: string) => (ko ? k : e)
  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        ...(opts.update ? [{ label: L('업데이트 확인…', 'Check for Updates…'), click: opts.update }] : []),
        { type: 'separator' },
        { label: L('설정…', 'Settings…'), accelerator: 'CmdOrCtrl+,', click: () => send('settings') },
        // 원격 데스크톱: 붙을 맥북 krill 주소를 바꾼다.
        ...(changeServer ? [{ label: L('krill 서버 바꾸기…', 'Change krill Server…'), click: changeServer }] : []),
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: L('파일', 'File'),
      submenu: [
        { label: L('새 터미널', 'New Terminal'), accelerator: 'CmdOrCtrl+T', click: () => send('new-terminal') },
        ...(browser
          ? [
              {
                label: L('새 브라우저 탭', 'New Browser Tab'),
                accelerator: 'CmdOrCtrl+Shift+B',
                click: () => send('new-browser'),
              },
            ]
          : []),
        { label: L('탭 닫기', 'Close Tab'), accelerator: 'CmdOrCtrl+W', click: () => send('close-tab') },
      ],
    },
    // 터미널 복사·붙여 넣기에 필요하다.
    { role: 'editMenu' },
    {
      label: L('보기', 'View'),
      submenu: [
        // 브라우저 탭을 보던 중이면 화면이 그 페이지만 다시 읽는다.
        {
          label: L('새로고침', 'Reload'),
          accelerator: 'CmdOrCtrl+R',
          click: (_item, w) => (browser ? send('reload') : reloadWindow(w)),
        },
        // 화면이 응답하지 않을 때 쓴다.
        ...(browser
          ? [
              {
                label: L('krill 화면 다시 읽기', 'Reload krill Window'),
                accelerator: 'CmdOrCtrl+Shift+R',
                click: (_item: unknown, w: BaseWindow | undefined) => reloadWindow(w),
              },
            ]
          : []),
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ]
  return Menu.buildFromTemplate(template)
}
