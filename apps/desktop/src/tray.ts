import { Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron'

export type TrayHost = { name: string; state: string }

type TrayOptions = {
  iconPath: string
  ko: boolean
  open(): void
  quit(): void
  /** If absent, the device list is not shown (remote desktop). */
  hosts?: () => Promise<TrayHost[]>
  update?: (() => void) | undefined
  changeServer?: () => void
}

/** Entries of the menu bar icon. */
export function trayTemplate(opts: Omit<TrayOptions, 'iconPath'>, hosts: TrayHost[]): MenuItemConstructorOptions[] {
  const L = (k: string, e: string) => (opts.ko ? k : e)
  const stateLabel = (s: string) =>
    s === 'connected'
      ? L('연결됨', 'Connected')
      : s === 'connecting'
        ? L('연결 중', 'Connecting')
        : L('연결 끊김', 'Disconnected')
  return [
    { label: L('Pitter 열기', 'Open Pitter'), click: opts.open },
    ...(opts.update ? [{ label: L('업데이트 확인…', 'Check for Updates…'), click: opts.update }] : []),
    ...(opts.changeServer
      ? [{ label: L('Pitter 서버 바꾸기…', 'Change Pitter Server…'), click: opts.changeServer }]
      : []),
    { type: 'separator' },
    ...(!opts.hosts
      ? []
      : hosts.length === 0
        ? [{ label: L('연결한 기기 없음', 'No devices'), enabled: false }]
        : hosts.map((h) => ({
            label: `${h.state === 'connected' ? '●' : '○'} ${h.name} — ${stateLabel(h.state)}`,
            enabled: false,
          }))),
    ...(opts.hosts ? [{ type: 'separator' as const }] : []),
    { label: L('종료', 'Quit'), click: opts.quit },
  ]
}

/** Menu bar icon. The app stays here after its window closes (design 5.2). Device state is read every 5 seconds. */
export function createTray(opts: TrayOptions): { destroy(): void } {
  const tray = new Tray(nativeImage.createFromPath(opts.iconPath))
  tray.setToolTip('Pitter')
  const render = (hosts: TrayHost[]) =>
    !tray.isDestroyed() && tray.setContextMenu(Menu.buildFromTemplate(trayTemplate(opts, hosts)))
  const list = opts.hosts
  const refresh = () =>
    list
      ? list()
          .then(render)
          .catch(() => render([]))
      : undefined
  render([])
  void refresh()
  const timer = list ? setInterval(() => void refresh(), 5000) : undefined
  return {
    destroy() {
      clearInterval(timer)
      tray.destroy()
    },
  }
}
