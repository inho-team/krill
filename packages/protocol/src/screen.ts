import { z } from 'zod'

/** Input that the viewing side sends to a device such as the remote Mac. Coordinates are ratios of the screen size. */
export const ScreenInput = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('pointer'),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    /** 1 left, 2 right */
    buttons: z.number().int().min(0).max(3),
    clicks: z.number().int().min(1).max(3),
  }),
  z.object({
    type: z.literal('wheel'),
    /** Pixels */
    dx: z.number().min(-2000).max(2000),
    dy: z.number().min(-2000).max(2000),
  }),
  z.object({
    type: z.literal('key'),
    /** `KeyboardEvent.code` */
    code: z.string().max(32),
    down: z.boolean(),
    /** 1 Shift, 2 Ctrl, 4 Alt, 8 Cmd */
    mods: z.number().int().min(0).max(15),
  }),
  z.object({ type: z.literal('text'), text: z.string().max(300) }),
  /** Releases all pressed keys and buttons. */
  z.object({ type: z.literal('release') }),
  /** Total frames received on this connection. The sender uses it to measure lag. */
  z.object({ type: z.literal('ack'), frames: z.number().int().min(0) }),
])
export type ScreenInput = z.infer<typeof ScreenInput>

export const ScreenStatus = z.object({
  type: z.literal('status'),
  state: z.enum(['starting', 'live', 'error']),
  code: z.enum(['no_screen_permission', 'helper_failed']).optional(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  canControl: z.boolean().optional(),
})
export type ScreenStatus = z.infer<typeof ScreenStatus>

/**
 * Codes for closing a screen connection. The daemon only uses disabled.
 * disabled: the screen is turned off, unavailable: cannot be viewed (no daemon, registration or screen module), retry: a short disconnection (only this one is retried).
 */
export const SCREEN_CLOSE = { disabled: 4403, unavailable: 4404, retry: 1012 } as const
