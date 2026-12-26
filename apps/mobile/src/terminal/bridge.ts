import type { Latch, SpecialKey } from './keys'

export type TerminalFont = 12 | 13 | 14
export type Look = { light: boolean; fontSize: TerminalFont }

/** App → terminal page */
export type ToPage =
  | { type: 'look'; look: Look }
  /** Clears the screen and draws from scratch. With answered, the server side replies to terminal queries. */
  | { type: 'snapshot'; data: string; cols: number; rows: number; answered: boolean }
  | { type: 'write'; data: string }
  | { type: 'latch'; latch: Latch }
  | { type: 'key'; key: SpecialKey }
  /** Sends fixed text as is (^C, symbols). */
  | { type: 'raw'; data: string }
  | { type: 'paste'; text: string }
  | { type: 'blur' }
  /** Asks for the text so far. */
  | { type: 'text' }

/** Terminal page → app */
export type FromPage =
  /** Ready to draw. It comes again when the page reloads. */
  | { type: 'ready'; cols: number; rows: number }
  | { type: 'size'; cols: number; rows: number }
  | { type: 'input'; data: string }
  /** A key held for one use was used. */
  | { type: 'latch'; latch: Latch }
  | { type: 'text'; text: string }
