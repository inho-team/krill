import * as z from 'zod'

/** 잠금 해제 토큰을 보내는 머리글. */
export const UNLOCK_HEADER = 'x-pitter-unlock'
/** 값이 1이면, 이 요청으로 자기 접속이 끊겨도 좋다고 사용자가 확인했다. */
export const CUT_HEADER = 'x-pitter-cut'

/** 한 번 풀면 이어지는 시간. */
export const UNLOCK_MS = 10 * 60_000

/** 원격 관리용 PIN. 맥 창에서 정한다. */
export const AdminPin = z.object({ pin: z.string().regex(/^\d{6,12}$/) }).strict()
export type AdminPin = z.infer<typeof AdminPin>

export type Unlocked = { token: string; expiresAt: number }

/** 기기 화면이 보는 잠금 상태. passkey는 지금 주소에서 쓸 수 있는 것이 있는지다. */
export type UnlockStatus = { pinSet: boolean; pinLocked: boolean; triesLeft: number; passkey: boolean }

/** 맥 창이 보는 잠금 상태. */
export type AdminLockStatus = { pinSet: boolean; devices: { id: string; pinLocked: boolean; passkeys: number }[] }

/** 패스키를 만들거나 확인할 때 브라우저에 줄 값. ids는 이 주소에 이미 등록한 패스키다. 값은 모두 base64url이다. */
export type PasskeyOptions = { challenge: string; rpId: string; ids: string[] }

const b64 = z.string().max(8192)
/** 새 패스키. publicKey는 브라우저가 주는 SPKI다. */
export const PasskeyCreated = z
  .object({ id: b64, clientData: b64, authData: b64, publicKey: b64, alg: z.union([z.literal(-7), z.literal(-257)]) })
  .strict()
export type PasskeyCreated = z.infer<typeof PasskeyCreated>

/** 패스키로 서명한 답. */
export const PasskeyAssertion = z.object({ id: b64, clientData: b64, authData: b64, signature: b64 }).strict()
export type PasskeyAssertion = z.infer<typeof PasskeyAssertion>
