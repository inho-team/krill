// macOS notifications. Called by the server's notifier. Not shown while a Pitter window is in front, since the screen already shows it.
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
