import type {
  MailAccount,
  BotTool,
  CliSessionMark,
  CliTaskState,
  Connection,
  HostKey,
  KnowledgeAnswer,
  ToolFiles,
  Transfer,
} from '@pitter/protocol'

/** 저장하는 맡긴 일. */
export type SavedTask = {
  id: string
  title: string
  agent: string
  model?: string
  effort?: string
  /** 처음 맡긴 본문. 다시 맡길 때 쓴다. 이 칸이 생기기 전의 작업에는 없다. */
  body?: string
  /** task close로 맡은 채팅을 닫았다. */
  chatClosed?: boolean
  /** 다시 맡긴 앞뒤 작업. */
  retryOf?: string
  retriedBy?: string
  state: CliTaskState
  /** 맡긴 쪽. sessionId는 목록에 나오는 첫 ID. chat이면 소식을 채팅으로 보낼 수 있다. */
  owner: { hostId: string | undefined; sessionId: string | null; chat: boolean }
  hostId: string
  worktreeId: string | null
  sessionId: string
  /** 새 워크트리. 다시 부를 때 같은 값으로 묻는다. */
  fresh?: {
    repoId: string
    name: string
    baseBranch: string
    left: number | null
    setupSkipped: boolean
    baseChanged: boolean
  }
  /** 마지막으로 맡긴 글. sendId: orca에 쓴 요청 ID(거부되어 새로 정했을 때만 requestId와 다르다). 다시 보낼 때 같은 글이 되게 저장한다. judged: 이 글의 차례를 이미 정했다. digest: 이어서 맡긴 본문의 해시. */
  round: { requestId: string; sendId?: string; text: string; sent: boolean; judged?: boolean; digest?: string }
  /** 같은 요청인지 가리는 입력의 해시. */
  input: string
  /** 이미 알린 차례. */
  told: string | null
  /** 마지막 소식. held: 아직 전하지 못했다, sent: 채팅으로 보냈다, taken: 기다리던 명령이 받았다. */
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

/** 명령으로 채팅을 멈추거나 닫은 기록. */
export type SavedSessionMark = CliSessionMark & { id: string; hostId: string; sessionId: string }

export type SavedTool = BotTool
/** 판 하나의 파일. id는 `도구:번호`다. */
export type SavedToolFiles = { toolId: string; n: number; files: ToolFiles }

export type SavedConnection = Omit<Connection, 'saved'>
export type SecretName = 'password' | 'privateKey' | 'passphrase'
/** 잠근 값(base64). 평문은 저장하지 않는다. */
export type SavedSecrets = { id: string } & Partial<Record<SecretName, string>>
/** A mail account. Its state and the app password are kept elsewhere. */
export type SavedMailAccount = Pick<MailAccount, 'id' | 'provider' | 'address' | 'label' | 'color' | 'createdAt'>
/** The locked app password (base64). Plain text is never stored. */
export type SavedMailSecret = { id: string; password: string }
export type SavedHostKey = { id: string; key: HostKey; trustedAt: number }

/** 전송 하나와 어디까지 했는지. 옮길 파일의 목록은 커서 따로 둔다. */
export type SavedTransfer = Pick<
  Transfer,
  'id' | 'connectionId' | 'direction' | 'name' | 'items' | 'to' | 'state' | 'skipped' | 'failure' | 'createdAt'
> & {
  /** 옮길 파일 수와 크기. */
  total: number
  bytes: number
  /** 다음에 옮길 파일의 순서와, 그 앞까지 옮긴 크기. */
  next: number
  done: number
  /** 옮기다 만 파일의 원본. 이을 때 그대로인지 본다. */
  part?: { size: number; modifiedAt: number }
  /** 함께 옮기던 작은 파일의 수(next부터)와, 그 가운데 다 옮긴 것의 순서. */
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
