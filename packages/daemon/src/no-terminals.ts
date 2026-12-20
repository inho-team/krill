import type { SessionManager } from './session-manager.js'

/** `Connection`이 터미널 쪽에 쓰는 것만 모은 입구. */
export type TerminalPort = Pick<
  SessionManager,
  'list' | 'onChange' | 'create' | 'attach' | 'write' | 'resize' | 'close' | 'detach' | 'destroy'
>

const REFUSED = '이 데몬은 터미널을 맡지 않는다'

/** 터미널 호스트 없이 화면만 맡는 데몬용. 목록은 늘 비어 있고 터미널을 만들거나 다루는 요청은 거절한다. */
export function noTerminals(): TerminalPort {
  const refuse = (): never => {
    throw new Error(REFUSED)
  }
  return {
    list: () => [],
    onChange: () => () => undefined,
    create: async () => refuse(),
    attach: async () => refuse(),
    write: refuse,
    resize: async () => refuse(),
    close: async () => refuse(),
    detach: async () => undefined,
    destroy: () => undefined,
  }
}
