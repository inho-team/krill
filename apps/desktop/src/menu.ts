import { BrowserWindow, Menu, type BaseWindow, type MenuItemConstructorOptions } from 'electron'
import type { DesktopCommand } from './commands.js'

/** The app name shown on screen. app.name picks the keychain item and is never shown (old-key.ts). */
export const APP_TITLE = 'Pitter'

const reloadWindow = (w: BaseWindow | undefined) => {
  if (w instanceof BrowserWindow) w.reload()
}

/** App menu entries. The page handles ⌃` itself, because a menu shortcut would swallow the keydown. */
export function menuTemplate(
  send: (cmd: DesktopCommand) => void,
  ko: boolean,
  opts: {
    update?: (() => void) | undefined
    trayOnClose?: { checked: boolean; set(checked: boolean): void }
    changeServer?: () => void
    /** 브라우저 탭이 있는 앱(맥)인지. */
    browser?: boolean
  } = {},
): MenuItemConstructorOptions[] {
  const { changeServer, browser } = opts
  const L = (k: string, e: string) => (ko ? k : e)
  return [
    {
      label: APP_TITLE,
      submenu: [
        { role: 'about', label: L('Pitter에 관하여', 'About Pitter') },
        ...(opts.update ? [{ label: L('업데이트 확인…', 'Check for Updates…'), click: opts.update }] : []),
        { type: 'separator' },
        { label: L('설정…', 'Settings…'), accelerator: 'CmdOrCtrl+,', click: () => send('settings') },
        // 원격 데스크톱: 붙을 맥북 Pitter 주소를 바꾼다.
        ...(changeServer ? [{ label: L('Pitter 서버 바꾸기…', 'Change Pitter Server…'), click: changeServer }] : []),
        { type: 'separator' },
        ...(opts.trayOnClose
          ? [
              {
                label: L('창을 닫으면 트레이에 유지', 'Keep running in tray on close'),
                type: 'checkbox' as const,
                checked: opts.trayOnClose.checked,
                click: (item: { checked: boolean }) => opts.trayOnClose?.set(item.checked),
              },
            ]
          : []),
        { role: 'hide', label: L('Pitter 가리기', 'Hide Pitter') },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: L('Pitter 종료', 'Quit Pitter') },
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
              {
                label: L('닫은 브라우저 탭 다시 열기', 'Reopen Closed Browser Tab'),
                accelerator: 'CmdOrCtrl+Shift+T',
                click: () => send('reopen-tab'),
              },
            ]
          : []),
        // 브라우저 페이지에 초점이 있어도 열린다. Windows의 Ctrl+K는 터미널이 쓴다.
        {
          label: L('빠른 이동…', 'Go to…'),
          accelerator: process.platform === 'darwin' ? 'Cmd+K' : 'Ctrl+Shift+K',
          click: () => send('quick-move'),
        },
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
                label: L('Pitter 화면 다시 읽기', 'Reload Pitter Window'),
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
}

export const buildMenu = (...of: Parameters<typeof menuTemplate>): Menu => Menu.buildFromTemplate(menuTemplate(...of))
