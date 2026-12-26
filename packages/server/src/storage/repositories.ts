import type { DatabaseSync } from 'node:sqlite'
import type {
  Team,
  Member,
  Ticket,
  Workflow,
  WorkflowRun,
  ReviewNote,
  AssistantBinding,
  Scene,
  VideoJob,
} from '@pitter/protocol'
import type {
  SavedAnswer,
  SavedConnection,
  SavedHostKey,
  SavedMailAccount,
  SavedMailSecret,
  SavedSecrets,
  SavedSessionMark,
  SavedTask,
  SavedTool,
  SavedToolFiles,
  SavedTransfer,
  SavedTransferPlan,
} from './records.js'

// Table names come only from the fixed list below.
// Items created in the same millisecond are returned in insertion order. ids are random, so they cannot be used for ordering.
function records<T>(db: DatabaseSync, table: string) {
  const list = db.prepare(`SELECT value FROM ${table} ORDER BY created_at, rowid`)
  const save = db.prepare(`INSERT INTO ${table}(id,value,created_at) VALUES (?,?,?)
    ON CONFLICT(id) DO UPDATE SET value=excluded.value, created_at=excluded.created_at`)
  const remove = db.prepare(`DELETE FROM ${table} WHERE id=?`)
  return {
    list: (): T[] => list.all().map((row) => JSON.parse(row.value as string) as T),
    save(id: string, value: T, at: number) {
      save.run(id, JSON.stringify(value), at)
    },
    delete(id: string) {
      remove.run(id)
    },
  }
}

export function repositories(db: DatabaseSync) {
  return {
    teams: records<Team>(db, 'teams'),
    members: records<Member>(db, 'members'),
    tickets: records<Ticket>(db, 'tickets'),
    counters: records<{ id: string; next: number }>(db, 'counters'),
    workflows: records<Workflow>(db, 'workflows'),
    workflowRuns: records<WorkflowRun>(db, 'workflow_runs'),
    notes: records<ReviewNote>(db, 'notes'),
    tasks: records<SavedTask>(db, 'tasks'),
    sessionMarks: records<SavedSessionMark>(db, 'session_marks'),
    assistant: records<AssistantBinding>(db, 'assistant'),
    assistantHome: records<string>(db, 'assistant_home'),
    daemons: records<unknown>(db, 'daemons'),
    computerLinks: records<unknown>(db, 'computer_links'),
    cliDevices: records<unknown>(db, 'cli_devices'),
    cliTerminals: records<unknown>(db, 'cli_terminals'),
    pushSubscriptions: records<unknown>(db, 'push_subscriptions'),
    deviceLocks: records<unknown>(db, 'device_locks'),
    botTools: records<SavedTool>(db, 'bot_tools'),
    botToolVersions: records<SavedToolFiles>(db, 'bot_tool_versions'),
    videoJobs: records<VideoJob>(db, 'video_jobs'),
    scenes: records<Scene>(db, 'scenes'),
    connections: records<SavedConnection>(db, 'connections'),
    connectionSecrets: records<SavedSecrets>(db, 'connection_secrets'),
    connectionHostKeys: records<SavedHostKey>(db, 'connection_host_keys'),
    transfers: records<SavedTransfer>(db, 'transfers'),
    transferPlans: records<SavedTransferPlan>(db, 'transfer_plans'),
    mailAccounts: records<SavedMailAccount>(db, 'mail_accounts'),
    mailSecrets: records<SavedMailSecret>(db, 'mail_secrets'),
    knowledgeAnswers: records<SavedAnswer>(db, 'knowledge_answers'),
  }
}
