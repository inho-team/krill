import * as z from 'zod'

// Saved logins. These only pass between the desktop app and its window, never over the server's HTTP.

/** An entry as shown without its password. origin is `https://example.com`. */
export type SavedLogin = {
  id: string
  origin: string
  username: string
  createdAt: number
  updatedAt: number
  usedAt?: number
}
/** locked: waiting for an answer in the macOS dialog. off: this app does not save them. broken: the file could not be opened. */
export type PasswordState = 'ready' | 'locked' | 'off' | 'broken'
/** none: the Mac has no fingerprint sensor, so it passes without asking. */
export type PasswordCheck = 'touch-id' | 'touch-id-unavailable' | 'none'
/** offer: asks whether to save after a login. confirmFill: asks for the fingerprint when filling too. */
export type PasswordPrefs = { offer: boolean; confirmFill: boolean }
export type PasswordList = {
  state: PasswordState
  logins: SavedLogin[]
  /** Origins for which saving is not offered. */
  never: string[]
  prefs: PasswordPrefs
  check: PasswordCheck
}
/** Asks whether to save a login that worked. The password is only in main. */
export type PasswordOffer = {
  id: string
  pageId: string
  origin: string
  username: string
  mode: 'save' | 'update'
}
/** Result of an import. conflicts is the number left as they were because a different password already exists. */
export type PasswordMerge = { imported: number; duplicates: number; conflicts: number; invalid: number }
/** One entry to import. url accepts only http(s) and is reduced to its origin. */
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
  /** Moves a file that could not be opened aside and starts over. */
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
