import * as z from 'zod'

/** State of outside access (phone). Read by the settings dialog on the local screen. */
export type RemoteStatus = {
  enabled: boolean
  /** The https address that the phone opens (Tailscale). */
  url?: string
  /** Local port only for outside access. */
  port?: number
  tailscale: 'ok' | 'missing' | 'error'
  error?: string
  keepPhoneSize: boolean
  restoreMinutes: number
}

/** One-time device registration code. */
export type PairCode = { code: string; expiresAt: number; url?: string }

export type DeviceSummary = { id: string; name: string; createdAt: number; lastSeenAt?: number }

/** Who this screen is: local (the window on the local Mac) or a registered device. */
export type WhoAmI = {
  kind: 'local' | 'device'
  deviceName?: string
  /** Only for devices: minutes until restoring after leaving a phone-size terminal, and the setting to keep it. Used in the screen's guidance text. */
  keepPhoneSize?: boolean
  restoreMinutes?: number
  /** Only for devices: the API version the server supports (API_VERSION). The app is installed separately, so it checks whether they match. */
  appApi?: number
}

export const RemoteSettingsPatch = z
  .object({
    enabled: z.boolean(),
    keepPhoneSize: z.boolean(),
    restoreMinutes: z.number().int().min(0).max(120),
  })
  .partial()
  .strict()
export type RemoteSettingsPatch = z.infer<typeof RemoteSettingsPatch>

/** The code is 8 uppercase letters and digits without easily confused characters (0, 1, O, I). */
export const ClaimRequest = z.object({
  code: z.string().regex(/^[A-HJ-NP-Z2-9]{8}$/),
  name: z.string().trim().min(1).max(60),
  /** A native app. It receives the device token in the body instead of a cookie. */
  client: z.literal('app').optional(),
})
export type ClaimRequest = z.infer<typeof ClaimRequest>

/** Answer to an app registration. The token is kept only in the phone's secure storage. */
export type AppPaired = WhoAmI & { token: string }

/** Server → local screen */
export type RemoteServerMessage = { v: 1; type: 'devices.changed'; devices: DeviceSummary[] }
