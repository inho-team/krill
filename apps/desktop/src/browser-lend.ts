// 폰에 빌려준 내 탭. 폰의 입력은 CDP로 들어와 Electron의 입력 이벤트가 오지 않으므로, 여기서 사용자가 만졌다고 알린다.
import type { BrowserHost } from '@pitter/server'

type Cdp = Awaited<ReturnType<BrowserHost['cdp']>>

/** 누르고 치는 것을 보내는 CDP. pressed는 새 창을 열 수 있는 누름, typed는 글을 적은 것이다. */
export function remoteHands(cdp: Cdp, on: { pressed(): void; typed(): void }): Cdp {
  return {
    ...cdp,
    send: (method, params, sessionId) => {
      const type = (params as { type?: string } | undefined)?.type
      // 끌어서 스크롤하는 동안의 이벤트는 누름으로 세지 않는다.
      if (type === 'touchEnd' || type === 'keyDown' || type === 'rawKeyDown') on.pressed()
      if (method === 'Input.insertText') on.typed()
      return cdp.send(method, params, sessionId)
    },
  }
}
