import type { ScreenInput, ScreenStatus } from '@pitter/protocol'

/** The reason the screen can no longer be viewed. The close code comes from the server. */
export type PageLost = 'silent' | 'decode_failed'

/** App → screen page */
export type ToPage =
  /** A new connection opened. Drop the previous connection's image and decoder. */
  | { type: 'open' }
  | { type: 'status'; status: ScreenStatus }
  /** One frame (base64). */
  | { type: 'frame'; data: string }
  /** The screen has stalled. Images left in the decoder are stale, so drawing them does not count. */
  | { type: 'stale' }
  /** The connection ended. Close the decoder. */
  | { type: 'close' }
  /** Whether finger control is allowed. When turned off, forget anything pressed. */
  | { type: 'allow'; on: boolean }
  /** Undo the zoom and show the whole screen. */
  | { type: 'fit' }

/** Screen page → app */
export type FromPage =
  /** The page has loaded. It comes again on a reload. If h264 is false, this phone cannot decode the screen. */
  | { type: 'ready'; h264: boolean }
  /** Something to send to the server (received frame count, finger input). */
  | { type: 'send'; input: ScreenInput }
  /** Drew an image from this connection. It comes again when the size changes. */
  | { type: 'drawn'; width: number; height: number }
  | { type: 'lost'; why: PageLost }
  /** Whether it is zoomed. Decides whether to show the fit button. */
  | { type: 'zoom'; on: boolean }
