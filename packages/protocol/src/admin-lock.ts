import * as z from 'zod'

/** 잠금 해제 토큰을 보내는 머리글. */
export const UNLOCK_HEADER = 'x-krill-unlock'
/** 값이 1이면, 이 요청으로 자기 접속이 끊겨도 좋다고 사용자가 확인했다. */
export const CUT_HEADER = 'x-krill-cut'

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
