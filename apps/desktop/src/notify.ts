// 맥 OS 알림. 서버의 알림기가 부르고, Pitter 창이 앞에 있으면 화면에 이미 보이므로 띄우지 않는다.
export type DesktopAlertDeps = {
  focused(): boolean
  show(n: { title: string; body: string }, onClick: () => void): void
  open(): void
}

export function desktopAlerts(d: DesktopAlertDeps): (a: { title: string; body: string; tag: string }) => void {
  return (a) => {
    if (d.focused()) return
    d.show({ title: a.title, body: a.body }, d.open)
  }
}
