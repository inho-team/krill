import type { Latch, SpecialKey } from './keys'

export type TerminalFont = 12 | 13 | 14
export type Look = { light: boolean; fontSize: TerminalFont }

/** 앱 → 터미널 페이지 */
export type ToPage =
  | { type: 'look'; look: Look }
  /** 화면을 지우고 처음부터 그린다. answered면 단말 질의에 서버 쪽이 답한다. */
  | { type: 'snapshot'; data: string; cols: number; rows: number; answered: boolean }
  | { type: 'write'; data: string }
  | { type: 'latch'; latch: Latch }
  | { type: 'key'; key: SpecialKey }
  /** 정해진 글을 그대로 보낸다(^C, 기호). */
  | { type: 'raw'; data: string }
  | { type: 'paste'; text: string }
  | { type: 'blur' }
  /** 지금까지의 글을 달라. */
  | { type: 'text' }

/** 터미널 페이지 → 앱 */
export type FromPage =
  /** 그릴 준비가 됐다. 페이지가 다시 뜨면 또 온다. */
  | { type: 'ready'; cols: number; rows: number }
  | { type: 'size'; cols: number; rows: number }
  | { type: 'input'; data: string }
  /** 한 번만 눌러 둔 키를 썼다. */
  | { type: 'latch'; latch: Latch }
  | { type: 'text'; text: string }
