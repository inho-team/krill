import * as z from 'zod'

// Files on saved servers (SFTP). The screen does not know what the protocol is (design: pitter-connections section 5.3).

/** Absolute path on the server. */
export const RemotePath = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^\/[^\0]*$/, 'A path starting with / is required.')
export type RemotePath = z.infer<typeof RemotePath>

/** Absolute path on this computer. Its form differs per operating system, so the server checks it. */
const LocalPath = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[^\0]+$/)

export const FileKind = z.enum(['file', 'dir', 'link', 'other'])
export type FileKind = z.infer<typeof FileKind>

export const RemoteEntry = z
  .object({
    name: z.string().min(1),
    kind: FileKind,
    size: z.int().min(0),
    /** Milliseconds. SFTP has a resolution of seconds. */
    modifiedAt: z.int().min(0),
    /** Permission bits (0o7777). Absent if this computer runs Windows. */
    mode: z.int().min(0).max(0o7777).optional(),
    /** What the link points to. If absent, the link is broken. */
    target: z.enum(['file', 'dir', 'other']).optional(),
  })
  .strict()
export type RemoteEntry = z.infer<typeof RemoteEntry>

/** One folder. path is the real location with links resolved. */
export const FolderListing = z
  .object({ path: z.string(), parent: z.string().optional(), entries: z.array(RemoteEntry) })
  .strict()
export type FolderListing = z.infer<typeof FolderListing>

/** Why a file operation failed. The screen picks the wording. */
export const FileFailure = z.enum([
  /** There is no connection for files. The screen opens one again. */
  'closed',
  'not_found',
  'denied',
  /** The same name already exists. */
  'exists',
  /** Not a text file, or not UTF-8. */
  'not_text',
  'too_large',
  /** The name is not accepted by this computer or the server. */
  'name',
  /** The original changed during the transfer. */
  'source_changed',
  /** The connection was lost. */
  'lost',
  /** The disk is full. */
  'full',
  'failed',
])
export type FileFailure = z.infer<typeof FileFailure>
export type FileError = { code: 'file_failed'; failure: FileFailure; message: string }

/** Limit for text files that are opened. */
export const REMOTE_TEXT_BYTES = 2 * 1024 * 1024

export const RemoteText = z
  .object({
    /** The real location with links resolved. Saving goes here too. */
    path: RemotePath,
    text: z.string(),
    /** Mark of the opened contents. Returned when saving, to see whether the file changed in the meantime. */
    hash: z.string().regex(/^[0-9a-f]{64}$/),
    modifiedAt: z.int().min(0),
  })
  .strict()
export type RemoteText = z.infer<typeof RemoteText>

export const RemoteTextSave = z
  .object({
    path: RemotePath,
    text: z.string().max(REMOTE_TEXT_BYTES),
    base: RemoteText.shape.hash,
    /** The user accepted overwriting in place a file that cannot be replaced by swapping. */
    inPlace: z.boolean().optional(),
  })
  .strict()
export type RemoteTextSave = z.infer<typeof RemoteTextSave>

export const RemoteTextSaved = z.discriminatedUnion('state', [
  z.object({ state: z.literal('saved'), file: RemoteText }).strict(),
  /** The file on the server changed after it was opened. It was not saved. */
  z.object({ state: z.literal('changed'), current: RemoteText }).strict(),
  /** An interruption while writing could truncate the file. It was not saved, and if the user accepts, it is sent again with inPlace. */
  z.object({ state: z.literal('confirm_in_place') }).strict(),
])
export type RemoteTextSaved = z.infer<typeof RemoteTextSaved>

const Paths = z.array(RemotePath).min(1).max(1000)

export const RemoteFolderCreate = z.object({ path: RemotePath }).strict()
export const RemoteRename = z.object({ from: RemotePath, to: RemotePath }).strict()
export const RemoteChmod = z.object({ path: RemotePath, mode: z.int().min(0).max(0o7777) }).strict()

/** Counted before deleting. */
export const RemoveCount = z
  .object({
    files: z.int().min(0),
    folders: z.int().min(0),
    links: z.int().min(0),
    bytes: z.int().min(0),
    /** There were too many, so counting stopped. */
    more: z.boolean(),
    /** A folder on a production connection. This name has to be typed to delete it. */
    confirm: z.string().optional(),
  })
  .strict()
export type RemoveCount = z.infer<typeof RemoveCount>
export const RemoteRemoveCheck = z.object({ paths: Paths }).strict()
export const RemoteRemove = z.object({ paths: Paths, confirm: z.string().max(1024).optional() }).strict()

// Transfers

/** up is from this computer to the server, and down is from the server to this computer. */
export const TransferDirection = z.enum(['up', 'down'])
export type TransferDirection = z.infer<typeof TransferDirection>

/** When the same name exists. */
export const OnConflict = z.enum(['overwrite', 'skip', 'rename'])
export type OnConflict = z.infer<typeof OnConflict>

export const TransferCheck = z
  .object({
    connectionId: z.string().min(1).max(64),
    direction: TransferDirection,
    /** Absolute paths of the files and folders to transfer. */
    from: z.array(LocalPath).min(1).max(1000),
    /** The destination folder. */
    to: LocalPath,
  })
  .strict()
export type TransferCheck = z.infer<typeof TransferCheck>

/** Counted before starting. If names collide, the screen asks about them all at once. */
export const TransferPlan = z
  .object({
    files: z.int().min(0),
    folders: z.int().min(0),
    bytes: z.int().min(0),
    /** Links and special files that are skipped. */
    skipped: z.int().min(0),
    conflicts: z.int().min(0),
    /** Collisions (positions in the destination folder). Only the first 200 are given. blocked ones cannot be overwritten because one is a file and the other a folder. */
    names: z.array(z.object({ path: z.string(), blocked: z.boolean() }).strict()),
  })
  .strict()
export type TransferPlan = z.infer<typeof TransferPlan>

export const TransferCreate = TransferCheck.extend({
  /** If absent, the transfer does not start when names collide. */
  onConflict: OnConflict.optional(),
  /** Individual choices (position in the destination folder → what to do). Checked before onConflict. */
  each: z.record(z.string(), OnConflict).optional(),
}).strict()
export type TransferCreate = z.infer<typeof TransferCreate>

export const TransferState = z.enum(['waiting', 'running', 'paused', 'failed', 'done'])
export type TransferState = z.infer<typeof TransferState>

export const Transfer = z
  .object({
    id: z.string(),
    connectionId: z.string(),
    direction: TransferDirection,
    /** Name of the first item. With several, items gives the count. */
    name: z.string(),
    items: z.int().min(1),
    to: z.string(),
    state: TransferState,
    files: z.object({ done: z.int().min(0), total: z.int().min(0) }).strict(),
    bytes: z.object({ done: z.int().min(0), total: z.int().min(0) }).strict(),
    skipped: z.int().min(0),
    /** The file being transferred now (position in the destination folder). */
    current: z.string().optional(),
    failure: FileFailure.optional(),
    createdAt: z.int().min(0),
  })
  .strict()
export type Transfer = z.infer<typeof Transfer>

/** restart transfers a changed original again from the beginning. */
export const TransferAction = z.object({ action: z.enum(['pause', 'resume', 'restart']) }).strict()
export type TransferAction = z.infer<typeof TransferAction>

/** Result of a cancel. leftover is a partly uploaded temporary file that could not be deleted because there was no connection. */
export type TransferCanceled = { ok: true; leftover?: string }
