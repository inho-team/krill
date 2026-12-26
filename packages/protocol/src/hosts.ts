import * as z from 'zod'

export const HostSummary = z.object({
  id: z.string(),
  name: z.string(),
  isLocal: z.boolean(),
  state: z.enum(['connecting', 'connected', 'disconnected']),
  terminalLaunch: z.enum(['submit', 'draft-and-submit']).optional(),
  terminalHost: z.enum(['posix', 'windows', 'cmd']).optional(),
  appVersion: z.string().optional(),
  verified: z.boolean().optional(),
  reason: z.string().optional(),
  retryAt: z.number().optional(),
  /** Round-trip time of the connection check (status.get) (ms). */
  latencyMs: z.number().optional(),
  /** The Pitter daemon attached to this device. If absent, none is attached. */
  daemon: z
    .object({
      state: z.enum(['connecting', 'connected', 'disconnected']),
      reason: z.enum(['unreachable', 'unauthorized']).optional(),
      /**
       * manual is a daemon that cannot be changed from here and has to be reinstalled on that device.
       * app_older means the daemon in this app is older than the one running, so the app has to be upgraded first.
       */
      update: z.enum(['available', 'updating', 'manual', 'app_older']).optional(),
      /** `false` for a screen-only daemon that does not handle terminals. orca creates new terminals on that device. */
      terminals: z.literal(false).optional(),
      /** State of a daemon that has the screen module. Whether it is on is shown only from the value the daemon reported. */
      screen: z
        .object({
          enabled: z.boolean(),
          permission: z.object({ screen: z.boolean(), input: z.boolean() }).optional(),
        })
        .optional(),
    })
    .optional(),
})
export type HostSummary = z.infer<typeof HostSummary>

export const AddHostRequest = z.object({ name: z.string().trim().min(1).max(64), pairingCode: z.string().min(1) })
export type AddHostRequest = z.infer<typeof AddHostRequest>
