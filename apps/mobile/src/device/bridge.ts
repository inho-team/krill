import type { DeviceInput, DeviceStatus } from '@pitter/protocol'

/** App → device screen page */
export type ToPage =
  /** A new connection opened. Drop the previous connection's image and decoder. jpeg: the server can also send JPEG (iOS). */
  | { type: 'open'; jpeg?: true }
  | { type: 'status'; status: DeviceStatus }
  /** One frame (base64). */
  | { type: 'frame'; data: string }
  /** The connection ended. Close the decoder. */
  | { type: 'close' }
  /** Whether finger control is allowed. */
  | { type: 'allow'; on: boolean }
  /** Where the agent last pressed (0..1). Used only on browser pages. */
  | { type: 'point'; at: { x: number; y: number } | null }

/** Device screen page → app */
export type FromPage =
  /** The page has loaded. It comes again on a reload. If h264 is false, this phone cannot decode Android screens. */
  | { type: 'ready'; h264: boolean }
  /** Finger input. cancelled: it ended because a system gesture took over. */
  | { type: 'send'; input: DeviceInput; cancelled?: true }
  /** Drew an image from this connection. */
  | { type: 'drawn' }
  /** The state the page settled on (including that it could not decode the image). */
  | { type: 'status'; status: DeviceStatus }
  /** A brief notice that does not change the state (bad_input, input_failed). */
  | { type: 'notice'; code: string }
