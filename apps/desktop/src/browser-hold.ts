import type { BrowserHost } from '@pitter/server'
import { screen, type BrowserWindow, type WebContents, type WebContentsView } from 'electron'

type Hold = ReturnType<BrowserHost['holdMouse']>
type Press = Parameters<Parameters<Hold['onPress']>[0]>[0]
const KEYS: Record<string, Press['key']> = { KeyC: 'c', KeyS: 's' }

/**
 * While picking an element, keeps presses from reaching the page and reports where they happened.
 * With keys, C and S pressed on the page count as presses too. The position is where the mouse was pointing.
 */
export function holdMouse(
  { wc, view, window }: { wc: WebContents; view: WebContentsView; window(): BrowserWindow | undefined },
  keys = false,
): Hold {
  let listener: ((at: Press) => void) | undefined
  let down = false
  let over = false
  /** Whether the picker is waiting for a press to be sent again. Only that press is let through to inspection. */
  let replay = false
  // A press before the inspector is ready only stores the first position.
  let pending: Press | undefined
  // Mouse events arrive without Shift, so it is tracked from key events. Focus is on the page or the window.
  let shift = false
  /** Where the mouse last moved (screen coordinates). The highlighted element belongs to this position. */
  let last: Electron.Point | undefined
  const send = (at: Press) => {
    if (!listener) {
      pending = at
      return
    }
    replay = true
    listener(at)
  }
  // Inside an iframe x and y are relative to it, so derive them from screen coordinates.
  const inPage = (at: Electron.Point): Electron.Point | undefined => {
    const w = window()
    if (!w || w.isDestroyed()) return undefined
    const [from, area, zoom] = [w.getContentBounds(), view.getBounds(), wc.getZoomFactor()]
    return { x: (at.x - from.x - area.x) / zoom, y: (at.y - from.y - area.y) / zoom }
  }
  const onShift = (_e: unknown, i: Electron.Input) =>
    void (shift = i.shift && !(i.type === 'keyUp' && i.key === 'Shift'))
  const onKey = (e: Electron.Event, i: Electron.Input) => {
    const key = KEYS[i.code]
    if (!key || i.type === 'keyUp' || i.meta || i.control || i.alt || i.shift) return
    e.preventDefault()
    if (i.isAutoRepeat || replay || pending) return
    const at = inPage(last ?? screen.getCursorScreenPoint())
    const { width, height } = view.getBounds()
    const zoom = wc.getZoomFactor()
    // Pointing outside the page leaves nothing to pick.
    if (at && at.x >= 0 && at.y >= 0 && at.x * zoom < width && at.y * zoom < height) send({ ...at, key })
  }
  const heard = [wc, window()?.webContents].filter((c) => c !== undefined)
  for (const c of heard) c.on('before-input-event', onShift)
  if (keys) wc.on('before-input-event', onKey)
  const off = () => void wc.off('before-mouse-event', hold)
  const hold = (e: Electron.Event, m: Electron.MouseInputEvent) => {
    if (m.type === 'mouseMove' && m.globalX !== undefined && m.globalY !== undefined)
      last = { x: m.globalX, y: m.globalY }
    else if (m.type === 'mouseUp') {
      // The release of the picking press comes after picking ends. Block that too.
      if (down || !over) e.preventDefault()
      down = false
      if (over) off()
    } else if (m.type === 'mouseDown') {
      if (over) return off()
      // The press sent again is always a single click. Block the second press of a double click that arrives meanwhile.
      if (replay && m.button === 'left' && m.clickCount === 1) {
        replay = false
        return
      }
      e.preventDefault()
      down = true
      if (m.button !== 'left' || replay || pending) return
      const at = inPage({ x: m.globalX ?? 0, y: m.globalY ?? 0 })
      if (at) send({ ...at, ...(shift ? { shift: true } : {}) })
    }
  }
  wc.on('before-mouse-event', hold)
  return {
    onPress: (l) => {
      if (over) return
      listener = l
      const first = pending
      pending = undefined
      if (first) send(first)
    },
    done: () => {
      over = true
      for (const c of heard) if (!c.isDestroyed()) c.off('before-input-event', onShift)
      if (wc.isDestroyed()) return
      wc.off('before-input-event', onKey)
      if (!down) off()
    },
  }
}
