import * as z from 'zod'

/** Header that carries the unlock token. */
export const UNLOCK_HEADER = 'x-pitter-unlock'
/** With value 1, the user confirmed that it is fine for this request to cut off their own connection. */
export const CUT_HEADER = 'x-pitter-cut'

/** How long one unlock lasts. */
export const UNLOCK_MS = 10 * 60_000

/** PIN for remote administration. Set in the Mac window. */
export const AdminPin = z.object({ pin: z.string().regex(/^\d{6,12}$/) }).strict()
export type AdminPin = z.infer<typeof AdminPin>

export type Unlocked = { token: string; expiresAt: number }

/** Lock state as seen by a device screen. passkey is whether there is one usable at the current address. */
export type UnlockStatus = { pinSet: boolean; pinLocked: boolean; triesLeft: number; passkey: boolean }

/** Lock state as seen by the Mac window. */
export type AdminLockStatus = { pinSet: boolean; devices: { id: string; pinLocked: boolean; passkeys: number }[] }

/** Values to give the browser when creating or checking a passkey. ids are the passkeys already registered at this address. All values are base64url. */
export type PasskeyOptions = { challenge: string; rpId: string; ids: string[] }

const b64 = z.string().max(8192)
/** A new passkey. publicKey is the SPKI given by the browser. */
export const PasskeyCreated = z
  .object({ id: b64, clientData: b64, authData: b64, publicKey: b64, alg: z.union([z.literal(-7), z.literal(-257)]) })
  .strict()
export type PasskeyCreated = z.infer<typeof PasskeyCreated>

/** Answer signed with a passkey. */
export const PasskeyAssertion = z.object({ id: b64, clientData: b64, authData: b64, signature: b64 }).strict()
export type PasskeyAssertion = z.infer<typeof PasskeyAssertion>
