// My tabs lent to the phone. Phone input arrives over CDP without Electron input events, so this reports that the user touched the page.
import type { BrowserHost } from '@pitter/server'

type Cdp = Awaited<ReturnType<BrowserHost['cdp']>>

/** CDP that sends presses and typing. pressed is a press that may open a new window, typed means text was entered. */
export function remoteHands(cdp: Cdp, on: { pressed(): void; typed(): void }): Cdp {
  return {
    ...cdp,
    send: (method, params, sessionId) => {
      const type = (params as { type?: string } | undefined)?.type
      // Events while dragging to scroll do not count as presses.
      if (type === 'touchEnd' || type === 'keyDown' || type === 'rawKeyDown') on.pressed()
      if (method === 'Input.insertText') on.typed()
      return cdp.send(method, params, sessionId)
    },
  }
}
