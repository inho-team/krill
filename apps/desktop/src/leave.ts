import { dialog, type BrowserWindow } from 'electron'

/**
 * With unsaved text, the screen blocks closing, reloading, and quitting. Ask instead of leaving it blocked.
 * Electron wants an answer on the spot, but waiting would also stop the server on the same thread.
 * Block it first, ask, and if the user discards, repeat the blocked action.
 */
export function guardLeave(
  w: BrowserWindow,
  opts: {
    ko: () => boolean
    /** Whether the app is quitting. */
    quitting: () => boolean
    /** Cancels quitting. */
    stay: () => void
    quit: () => void
    /** A question attached to a minimized window is not visible, so show the window first. */
    show: () => void
  },
): { closing(): void; load(url: string): void } {
  const wc = w.webContents
  let closing = false
  let going: string | undefined
  let again: (() => void) | undefined
  let discard = false
  const ask = async (): Promise<void> => {
    const ko = opts.ko()
    opts.show()
    const { response } = await dialog.showMessageBox(w, {
      type: 'question',
      message: ko ? '저장하지 않은 글이 있어요. 버리고 계속할까요?' : 'You have unsaved changes. Discard them?',
      buttons: ko ? ['버리기', '돌아가기'] : ['Discard', 'Go Back'],
      defaultId: 1,
      cancelId: 1,
    })
    const redo = again
    again = undefined
    if (response !== 0 || w.isDestroyed()) return
    discard = true
    redo?.()
  }
  wc.on('will-prevent-unload', (e) => {
    if (discard) {
      discard = false
      return e.preventDefault()
    }
    const asked = again !== undefined
    const url = going
    // If another action comes while asking, do the last one.
    if (opts.quitting()) again = opts.quit
    else if (closing) again = () => w.close()
    else if (url) again = () => void wc.loadURL(url).catch(() => {})
    else again = () => wc.reload()
    opts.stay()
    closing = false
    going = undefined
    if (!asked) void ask()
  })
  // If it passed without asking (saved in the meantime), do not discard text written later.
  wc.on('did-start-navigation', (d) => {
    if (!d.isMainFrame || d.isSameDocument) return
    discard = false
    going = undefined
  })
  return {
    closing: () => void (closing = true),
    load: (url) => {
      going = url
      void wc.loadURL(url).catch(() => {})
    },
  }
}
