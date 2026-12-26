import { dialog, type BrowserWindow } from 'electron'

/**
 * 저장하지 않은 글이 있으면 화면이 닫기·새로고침·종료를 막는다. 막은 채로 두지 않고 묻는다.
 * Electron은 그 자리에서 답을 받으려 하지만, 기다리면 같은 스레드의 서버까지 멈춘다.
 * 일단 막아 두고 물은 뒤, 버린다고 하면 막힌 동작을 다시 한다.
 */
export function guardLeave(
  w: BrowserWindow,
  opts: {
    ko: () => boolean
    /** 앱을 끝내는 중인지. */
    quitting: () => boolean
    /** 끝내기를 그만둔다. */
    stay: () => void
    quit: () => void
    /** 최소화한 창에 붙은 물음은 보이지 않으므로 먼저 창을 띄운다. */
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
    // 묻는 사이 다른 동작을 하면 마지막 것을 한다.
    if (opts.quitting()) again = opts.quit
    else if (closing) again = () => w.close()
    else if (url) again = () => void wc.loadURL(url).catch(() => {})
    else again = () => wc.reload()
    opts.stay()
    closing = false
    going = undefined
    if (!asked) void ask()
  })
  // 묻지 않고 넘어갔으면(그 사이 저장했다) 다음에 쓴 글까지 버리지 않는다.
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
