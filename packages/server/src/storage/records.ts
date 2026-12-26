import type {
  MailAccount,
  BotTool,
  ChannelAccess,
  CliSessionMark,
  CliTaskState,
  Connection,
  HostKey,
  KnowledgeAnswer,
  ToolFiles,
  Transfer,
} from '@pitter/protocol'

/** Handed-out work as stored. */
export type SavedTask = {
  id: string
  title: string
  agent: string
  model?: string
  effort?: string
  /** Permission passed to a task a bot started. Unset means the device default. */
  permissionMode?: ChannelAccess
  /** The body as first handed out. Used when handing it out again. Missing on tasks from before this field existed. */
  body?: string
  /** The chat that took the work was closed with task close. */
  chatClosed?: boolean
  /** The tasks before and after a retry. */
  retryOf?: string
  retriedBy?: string
  state: CliTaskState
  /** Who handed it out. sessionId is the first ID, the one shown in lists. With chat, news can be sent to a chat. */
  owner: { hostId: string | undefined; sessionId: string | null; chat: boolean }
  hostId: string
  worktreeId: string | null
  sessionId: string
  /** New worktree. Repeated calls ask with the same values. */
  fresh?: {
    repoId: string
    name: string
    baseBranch: string
    left: number | null
    setupSkipped: boolean
    baseChanged: boolean
  }
  /** The last text handed out. sendId: the request ID used with orca (differs from requestId only when it was refused and a new one was chosen). Stored so a resend is the same text. judged: the turn for this text has already been decided. digest: hash of the follow-up body. */
  round: { requestId: string; sendId?: string; text: string; sent: boolean; judged?: boolean; digest?: string }
  /** Hash of the input, to tell whether it is the same request. */
  input: string
  /** The turn already announced. */
  told: string | null
  /** Latest news. held: not delivered yet, sent: sent to the chat, taken: received by a waiting command. */
  news: {
    requestId: string
    state: CliTaskState
    text: string
    answer: string | null
    cut: boolean
    how: 'held' | 'sent' | 'taken'
  } | null
  createdAt: number
  updatedAt: number
}

/** Record of a chat stopped or closed by a command. */
export type SavedSessionMark = CliSessionMark & { id: string; hostId: string; sessionId: string }

export type SavedTool = BotTool
/** The files of one version. id is `tool:number`. */
export type SavedToolFiles = { toolId: string; n: number; files: ToolFiles }

export type SavedConnection = Omit<Connection, 'saved'>
export type SecretName = 'password' | 'privateKey' | 'passphrase'
/** Locked value (base64). Plain text is never stored. */
export type SavedSecrets = { id: string } & Partial<Record<SecretName, string>>
/** A mail account. Its state and the app password are kept elsewhere. */
export type SavedMailAccount = Pick<MailAccount, 'id' | 'provider' | 'address' | 'label' | 'color' | 'createdAt'>
/** The locked app password (base64). Plain text is never stored. */
export type SavedMailSecret = { id: string; password: string }
export type SavedHostKey = { id: string; key: HostKey; trustedAt: number }

/** One transfer and how far it got. The list of files to move is large, so it is kept separately. */
export type SavedTransfer = Pick<
  Transfer,
  'id' | 'connectionId' | 'direction' | 'name' | 'items' | 'to' | 'state' | 'skipped' | 'failure' | 'createdAt'
> & {
  /** Number and size of the files to move. */
  total: number
  bytes: number
  /** Position of the next file to move, and the size moved before it. */
  next: number
  done: number
  /** The original of a partly moved file. Checked for being unchanged when resuming. */
  part?: { size: number; modifiedAt: number }
  /** Number of small files moved together (from next on), and the positions of those already done. */
  batch?: number
  ahead?: number[]
}
export type SavedTransferPlan = {
  id: string
  folders: string[]
  files: {
    from: string
    to: string
    at: string
    size: number
    modifiedAt: number
    mode?: number
    replaces?: true
  }[]
}

export type SavedAnswer = KnowledgeAnswer
