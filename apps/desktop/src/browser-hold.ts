import type { BrowserHost } from '@pitter/server'
import { screen, type BrowserWindow, type WebContents, type WebContentsView } from 'electron'

type Hold = ReturnType<BrowserHost['holdMouse']>
type Press = Parameters<Parameters<Hold['onPress']>[0]>[0]
const KEYS: Record<string, Press['key']> = { KeyC: 'c', KeyS: 's' }

/**
 * 요소를 고르는 동안 페이지에 누름이 가지 않게 막고, 누른 자리를 알린다.
 * keys면 페이지에서 누른 C와 S도 누름으로 친다. 자리는 마우스가 가리키던 곳이다.
 */
export function holdMouse(
  { wc, view, window }: { wc: WebContents; view: WebContentsView; window(): BrowserWindow | undefined },
  keys = false,
): Hold {
  let listener: ((at: Press) => void) | undefined
  let down = false
  let over = false
  /** 고르는 쪽이 다시 보낼 누름을 기다리는가. 그 누름만 검사에 닿게 둔다. */
  let replay = false
  // 검사 도구가 준비되기 전에 누르면 첫 위치만 보관한다.
  let pending: Press | undefined
  // 마우스의 신호에는 Shift가 담겨 오지 않아 키의 신호로 안다. 초점은 페이지나 창에 있다.
  let shift = false
  /** 마우스가 마지막으로 움직인 자리(화면 좌표). 강조된 요소가 이 자리의 것이다. */
  let last: Electron.Point | undefined
  const send = (at: Press) => {
    if (!listener) {
      pending = at
      return
    }
    replay = true
    listener(at)
  }
  // iframe 안에서는 x·y가 그 안의 좌표라, 화면 좌표에서 구한다.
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
    // 페이지 밖을 가리키면 고를 것이 없다.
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
      // 고른 누름의 뗌은 고르기가 끝난 뒤에 온다. 그것까지 막는다.
      if (down || !over) e.preventDefault()
      down = false
      if (over) off()
    } else if (m.type === 'mouseDown') {
      if (over) return off()
      // 다시 보낸 누름은 늘 한 번 누름이다. 그사이 온 더블클릭의 두 번째 누름은 막는다.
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
