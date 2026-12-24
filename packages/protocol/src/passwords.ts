import * as z from 'zod'

// 저장한 로그인. 데스크톱 앱과 그 창 사이에서만 오가고 서버의 HTTP로는 나가지 않는다.

/** 비밀번호 없이 보이는 항목. origin은 `https://example.com`이다. */
export type SavedLogin = {
  id: string
  origin: string
  username: string
  createdAt: number
  updatedAt: number
  usedAt?: number
}
/** locked: macOS의 확인 창에 답하기를 기다림. off: 이 앱에서는 저장하지 않음. broken: 파일을 열지 못함. */
export type PasswordState = 'ready' | 'locked' | 'off' | 'broken'
/** none: 지문이 없는 맥이라 묻지 않고 통과한다. */
export type PasswordCheck = 'touch-id' | 'touch-id-unavailable' | 'none'
/** offer: 로그인한 뒤 저장할지 묻는다. confirmFill: 채울 때도 지문을 묻는다. */
export type PasswordPrefs = { offer: boolean; confirmFill: boolean }
export type PasswordList = {
  state: PasswordState
  logins: SavedLogin[]
  /** 저장할지 묻지 않는 출처. */
  never: string[]
  prefs: PasswordPrefs
  check: PasswordCheck
}
/** 통한 로그인을 저장할지 묻는다. 비밀번호는 main에만 있다. */
export type PasswordOffer = {
  id: string
  pageId: string
  origin: string
  username: string
  mode: 'save' | 'update'
}
/** 가져온 결과. conflicts는 다른 비밀번호가 이미 있어 그대로 둔 수다. */
export type PasswordMerge = { imported: number; duplicates: number; conflicts: number; invalid: number }
/** 가져올 항목 하나. url은 http(s)만 받아 출처로 줄인다. */
export type PasswordRow = { url: string; username: string; password: string; note?: string; createdAt?: number }

export type PasswordFail =
  | 'denied'
  | 'gone'
  | 'unavailable'
  | 'duplicate'
  | 'bad_site'
  | 'bad_password'
  | 'csv_large'
  | 'csv_rows'
  | 'csv_columns'
  | 'csv_broken'

const profile = z.string().min(1).max(100)
const id = z.string().min(1).max(100)
const text = z.string().max(1000)
const login = { username: text, password: text, note: text }
export const PASSWORD_CSV_BYTES = 1024 * 1024
export const PasswordAct = z.discriminatedUnion('do', [
  z.object({ do: z.literal('list'), profile }).strict(),
  z.object({ do: z.literal('add'), profile, site: z.string().max(2048), ...login }).strict(),
  z.object({ do: z.literal('edit'), profile, id, ...login }).strict(),
  z.object({ do: z.literal('remove'), profile, id }).strict(),
  z.object({ do: z.literal('removeAll'), profile }).strict(),
  z.object({ do: z.literal('show'), profile, id }).strict(),
  z.object({ do: z.literal('copy'), profile, id }).strict(),
  z.object({ do: z.literal('askAgain'), profile, origin: z.string().max(2048) }).strict(),
  z.object({ do: z.literal('csv'), profile, text: z.string().max(PASSWORD_CSV_BYTES * 4) }).strict(),
  /** 열지 못한 파일을 옆에 치워 두고 새로 시작한다. */
  z.object({ do: z.literal('startOver'), profile }).strict(),
  z.object({ do: z.literal('prefs'), offer: z.boolean().optional(), confirmFill: z.boolean().optional() }).strict(),
  z.object({ do: z.literal('offers') }).strict(),
  z.object({ do: z.literal('answer'), id, to: z.enum(['save', 'never', 'dismiss']), username: text }).strict(),
])
export type PasswordAct = z.infer<typeof PasswordAct>
export type PasswordReply<T extends PasswordAct['do'] = PasswordAct['do']> = T extends 'list'
  ? PasswordList
  : T extends 'show'
    ? { password: string; note: string } | { failed: PasswordFail }
    : T extends 'csv'
      ? PasswordMerge | { failed: PasswordFail }
      : T extends 'offers'
        ? PasswordOffer[]
        : { failed?: PasswordFail }
