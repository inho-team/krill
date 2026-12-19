import { app, Menu, type MenuItemConstructorOptions } from 'electron'
import type { DesktopCommand } from './commands.js'

/** 앱 메뉴. ⌃` 는 화면이 직접 받는다(메뉴 단축키로 잡으면 화면 keydown까지 안 간다). */
export function buildMenu(send: (cmd: DesktopCommand) => void, ko: boolean, changeServer?: () => void): Menu {
  const L = (k: string, e: string) => (ko ? k : e)
  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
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
        { label: L('탭 닫기', 'Close Tab'), accelerator: 'CmdOrCtrl+W', click: () => send('close-tab') },
      ],
    },
    // 터미널 복사·붙여 넣기에 필요하다.
    { role: 'editMenu' },
    {
      label: L('보기', 'View'),
      submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'togglefullscreen' }],
    },
    { role: 'windowMenu' },
  ]
  return Menu.buildFromTemplate(template)
}
