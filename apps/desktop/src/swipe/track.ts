// 트랙패드의 손짓과 페이지의 휠 값을 짝지어 뒤로·앞으로를 정한다. orca(MIT)의 history-swipe-tracking.ts를 옮겼다
// (출처: packages/orca-client/NOTICE.md).
import { systemPreferences } from 'electron'
import { SWIPE_GESTURE, SWIPE_LOCK, SWIPE_WHEEL } from './channels.js'
import { readSwipeWheel, SwipeGesture, type SwipeDirection, type SwipeUpdate } from './gesture.js'
import { onTrackpad } from './trackpad.js'

/** macOS에서만 동작한다. 시스템 설정에서 "페이지 쓸어넘기기"를 껐으면 하지 않는다. */
export function trackSwipe({
  contents,
  isSuppressed,
  canNavigate = () => true,
  onUpdate,
}: {
  contents: Electron.WebContents
  isSuppressed: () => boolean
  canNavigate?: (direction: SwipeDirection) => boolean
  onUpdate: (update: SwipeUpdate) => void
}): () => void {
  if (process.platform !== 'darwin') {
    return () => {}
  }
  const gesture = new SwipeGesture()
  let touchActive = false
  let scrollAwaitingTouch = false
  let armed = false
  let locked = false

  // 끝나는 길은 모두 여기를 지난다. 페이지가 잠근 스크롤도 함께 푼다.
  const disarm = (): void => {
    if (armed && !contents.isDestroyed()) {
      contents.send(SWIPE_GESTURE, null)
    }
    armed = false
    locked = false
    scrollAwaitingTouch = false
  }

  const arm = (): void => {
    if (!contents.isDestroyed() && !isSuppressed() && systemPreferences.isSwipeTrackingFromScrollEventsEnabled()) {
      armed = true
      contents.send(SWIPE_GESTURE, gesture.begin())
    }
  }

  // 마지막 휠 뒤에 막혔을 수 있어 옮기기 전에 다시 본다.
  const settle = (update: SwipeUpdate | null): void => {
    if (update) {
      onUpdate(update.kind === 'commit' && isSuppressed() ? { kind: 'cancel' } : update)
    }
  }

  const release = (): void => {
    disarm()
    settle(gesture.release())
  }

  const end = (): void => {
    disarm()
    settle(gesture.end())
  }

  // 초점을 잃은 것은 손을 뗀 것이 아니므로 옮기지 않는다.
  const cancel = (): void => {
    touchActive = false
    disarm()
    if (gesture.end()) {
      onUpdate({ kind: 'cancel' })
    }
  }

  // 손가락이 닿은 것을 봐야 시작한다. 마우스 휠과 관성으로는 옮기지 않는다.
  const offPhase = onTrackpad((phase) => {
    if (phase === 'begin') {
      touchActive = true
      // 손가락이 닿았다는 알림은 스크롤 시작보다 늦게 올 수 있다.
      if (scrollAwaitingTouch) {
        scrollAwaitingTouch = false
        arm()
      }
    } else if (phase === 'cancel') {
      cancel()
    } else {
      touchActive = false
      release()
    }
  })
  if (!offPhase) {
    return () => {}
  }

  const onInput = (_event: Electron.Event, input: Electron.InputEvent): void => {
    if (input.type === 'gestureScrollBegin') {
      const hadTouch = touchActive
      touchActive = false
      end()
      if (hadTouch) {
        arm()
      } else if (!isSuppressed()) {
        scrollAwaitingTouch = true
      }
    } else if (input.type === 'gestureScrollEnd') {
      end()
    }
  }

  const onNavigation = (details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>): void => {
    if (details.isMainFrame && !details.isSameDocument) {
      cancel()
    }
  }

  const onWheel = (event: Electron.IpcMainEvent, channel: string, ...args: unknown[]): void => {
    if (channel !== SWIPE_WHEEL) {
      return
    }
    if (contents.isDestroyed()) {
      cancel()
      return
    }
    if (!contents.mainFrame || event.senderFrame !== contents.mainFrame) {
      return
    }
    const wheel = readSwipeWheel(args[0])
    if (!wheel) {
      return
    }
    if (isSuppressed()) {
      cancel()
      return
    }
    const update = gesture.record(wheel)
    if (update?.kind === 'progress' && !locked) {
      if (canNavigate(update.direction)) {
        locked = true
        contents.send(SWIPE_LOCK, wheel.gestureId)
      } else {
        // 그쪽으로 갈 곳이 없으면 스크롤을 그대로 둔다.
        disarm()
        gesture.end()
        return
      }
    }
    if (!gesture.isDeciding) {
      disarm()
    }
    if (update) {
      onUpdate(update)
    }
  }

  contents.on('input-event', onInput)
  contents.on('blur', cancel)
  contents.on('ipc-message', onWheel)
  contents.on('did-start-navigation', onNavigation)
  contents.once('destroyed', cancel)

  return () => {
    cancel()
    offPhase()
    if (!contents.isDestroyed()) {
      contents.off('input-event', onInput)
      contents.off('blur', cancel)
      contents.off('ipc-message', onWheel)
      contents.off('did-start-navigation', onNavigation)
      contents.off('destroyed', cancel)
    }
  }
}
