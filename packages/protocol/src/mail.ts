import * as z from 'zod'
import type { ApiError } from './errors.js'

// Mail: read-only inboxes of several accounts in one list (design: pitter-mail).

/** Services Pitter can read. The server address is fixed per service and never comes from the user. */
export const MailProvider = z.enum(['gmail', 'naver'])
export type MailProvider = z.infer<typeof MailProvider>

const Id = z.string().min(1).max(64)
const Label = z.string().trim().min(1).max(40)
const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const Address = z.string().trim().max(254).pipe(z.email())
/** Services show app passwords in groups, so spaces are dropped. */
const AppPassword = z
  .string()
  .max(256)
  .transform((v) => v.replace(/\s/g, ''))
  .pipe(z.string().min(1))

/** Why an account could not be read. The screen picks the wording. */
export const MailFailure = z.enum([
  /** The service refused the address or the app password. */
  'auth',
  /** The saved app password could not be opened. */
  'secret',
  'dns',
  'timeout',
  /** The connection was refused or dropped. */
  'lost',
  /** The certificate could not be verified. */
  'tls',
  /** The service gave an answer Pitter does not understand. */
  'protocol',
])
export type MailFailure = z.infer<typeof MailFailure>

export const MailAccountState = z.enum(['connecting', 'ready', 'offline', 'auth_failed'])
export type MailAccountState = z.infer<typeof MailAccountState>

/** An account as the screen sees it. It never carries the app password. */
export const MailAccount = z
  .object({
    id: Id,
    provider: MailProvider,
    address: z.string(),
    label: Label,
    color: Color,
    createdAt: z.int().min(0),
    state: MailAccountState,
    failure: MailFailure.optional(),
    /** Still reading the list of the last 90 days. */
    syncing: z.boolean(),
    /** When the list last matched the service. */
    syncedAt: z.int().min(0).optional(),
    /** The app password is kept in memory only and is gone after a restart. */
    temporary: z.boolean(),
  })
  .strict()
export type MailAccount = z.infer<typeof MailAccount>

export const MailAccountCreate = z
  .object({ provider: MailProvider, address: Address, password: AppPassword, label: Label, color: Color })
  .strict()
export type MailAccountCreate = z.infer<typeof MailAccountCreate>

export const MailAccountUpdate = z
  .object({ label: Label.optional(), color: Color.optional(), password: AppPassword.optional() })
  .strict()
export type MailAccountUpdate = z.infer<typeof MailAccountUpdate>

export type MailPerson = { name: string; address: string }

export type MailRow = {
  id: string
  accountId: string
  from: MailPerson
  subject: string
  at: number
  /** The state in the original mailbox. Opening a message in Pitter does not change it. */
  unread: boolean
  attachments: boolean
}

export type MailPage = {
  rows: MailRow[]
  /** Pass it as `before` to read on. Absent on the last page. */
  next?: string
  accounts: MailAccount[]
}

export type MailSearchResult = {
  rows: MailRow[]
  /** Accounts that could not be searched. The rows of the others are still valid. */
  failed: { accountId: string; failure: MailFailure }[]
  /** Accounts with more matches than are shown. */
  more: string[]
}

export type MailAttachment = { part: string; name: string; type: string; size: number }

export type MailBody = {
  row: MailRow
  to: MailPerson[]
  /** Cleaned HTML. Show it only in a frame without scripts. */
  html: string
  /** Remote images left out. */
  blockedImages: number
  /** The text was longer than the limit. */
  truncated: boolean
  attachments: MailAttachment[]
}

/** The accounts or the list changed. The content is not sent; the screen reads it again. */
export type MailServerMessage = { v: 1; type: 'mail.changed' }

export type MailApiError = ApiError & { failure?: MailFailure }
