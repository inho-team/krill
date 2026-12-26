// Pairs trackpad gestures with the page's wheel values to decide back or forward. Ported from history-swipe-tracking.ts in orca (MIT)
// (source: packages/orca-client/NOTICE.md).
import { systemPreferences } from 'electron'
import { SWIPE_GESTURE, SWIPE_LOCK, SWIPE_WHEEL } from './channels.js'
import { readSwipeWheel, SwipeGesture, type SwipeDirection, type SwipeUpdate } from './gesture.js'
import { onTrackpad } from './trackpad.js'

/** Works only on macOS. Does nothing if "Swipe between pages" is off in System Settings. */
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

  // Every ending passes through here. It also releases the scrolling the page locked.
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

  // It may have been blocked after the last wheel event, so check again before navigating.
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

  // Losing focus is not lifting the fingers, so do not navigate.
  const cancel = (): void => {
    touchActive = false
    disarm()
    if (gesture.end()) {
      onUpdate({ kind: 'cancel' })
    }
  }

  // Starts only after seeing the fingers touch. A mouse wheel or momentum does not navigate.
  const offPhase = onTrackpad((phase) => {
    if (phase === 'begin') {
      touchActive = true
      // The finger touch event can arrive later than the start of scrolling.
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
        // If there is nowhere to go that way, leave scrolling as is.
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
