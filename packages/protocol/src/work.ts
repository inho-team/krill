/** done: just finished. unknown: the connection was lost, so the current state is not known. */
export type WorkState = 'working' | 'attention' | 'done' | 'unknown'

export type WorkFile = { path: string; added: number; removed: number; deleted?: true }

/** One card on the work floor. The title and the last words are in the session list (AgentSummary). */
export type WorkCard = {
  hostId: string
  sessionId: string
  state: WorkState
  /** When it became done. */
  endedAt?: number
  /** Title of the work assigned through Pitter. */
  task?: string
  startedAt?: number
  /** The tool in use now. target is only the first line, cut if long. */
  tool?: { name: string; target: string }
  /** One line of the question or approval it is waiting on. */
  ask?: string
  /** The most recent of the files edited in this turn. */
  files: WorkFile[]
  fileCount: number
  /** The details could not be read. */
  failed?: true
}
