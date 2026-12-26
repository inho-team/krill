/** done: 방금 마쳤다. unknown: 연결이 끊겨 지금 상태를 모른다. */
export type WorkState = 'working' | 'attention' | 'done' | 'unknown'

export type WorkFile = { path: string; added: number; removed: number; deleted?: true }

/** 작업 현장의 카드 하나. 제목과 마지막 말은 세션 목록(AgentSummary)에 있다. */
export type WorkCard = {
  hostId: string
  sessionId: string
  state: WorkState
  /** done이 된 시각. */
  endedAt?: number
  /** Pitter로 맡긴 일의 제목. */
  task?: string
  startedAt?: number
  /** 지금 쓰는 도구. target은 첫 줄만, 길면 자른다. */
  tool?: { name: string; target: string }
  /** 기다리는 질문이나 승인 한 줄. */
  ask?: string
  /** 이번 턴에 고친 파일 가운데 최근 것. */
  files: WorkFile[]
  fileCount: number
  /** 자세한 내용을 읽지 못했다. */
  failed?: true
}
