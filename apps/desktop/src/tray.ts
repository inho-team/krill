import { Menu, nativeImage, Tray } from 'electron'

export type TrayHost = { name: string; state: string }

/** 메뉴 막대 아이콘. 창을 닫아도 앱은 여기 남는다(설계 5.2). 기기 상태는 5초마다 새로 읽는다. */
export function createTray(opts: {
  iconPath: string
  ko: boolean
  open(): void
  quit(): void
  hosts(): Promise<TrayHost[]>
}): { destroy(): void } {
  const tray = new Tray(nativeImage.createFromPath(opts.iconPath))
  tray.setToolTip('krill')
  const L = (k: string, e: string) => (opts.ko ? k : e)
  const stateLabel = (s: string) =>
    s === 'connected'
      ? L('연결됨', 'Connected')
      : s === 'connecting'
        ? L('연결 중', 'Connecting')
        : L('연결 끊김', 'Disconnected')
  const render = (hosts: TrayHost[]) =>
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: L('krill 열기', 'Open krill'), click: opts.open },
        { type: 'separator' },
        ...(hosts.length === 0
          ? [{ label: L('연결한 기기 없음', 'No devices'), enabled: false }]
          : hosts.map((h) => ({
              label: `${h.state === 'connected' ? '●' : '○'} ${h.name} — ${stateLabel(h.state)}`,
              enabled: false,
            }))),
        { type: 'separator' },
        { label: L('종료', 'Quit'), click: opts.quit },
      ]),
    )
  const refresh = () =>
    opts
      .hosts()
      .then(render)
      .catch(() => render([]))
  render([])
  void refresh()
  const timer = setInterval(() => void refresh(), 5000)
  return {
    destroy() {
      clearInterval(timer)
      tray.destroy()
    },
  }
}
