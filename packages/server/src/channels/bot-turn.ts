import type { ReadEntry } from '@pitter/orca-client'
import type { ChannelRef, ChannelRun, ChannelSession, ChannelWorker, Member } from '@pitter/protocol'
import type { SavedTask } from '../storage/records.js'
import { isRunning } from '../tasks/task-store.js'

/** How many read reports to remember. */
const HEARD_MAX = 200

/**
 * git commands a bot may run in a worker's worktree without asking, only in this exact form.
 * Allowing extra options would let it write files with options such as --output.
 */
export const LOOKS = ['status --short', 'log --oneline -20', 'diff', 'diff HEAD', 'show HEAD', 'show --stat HEAD']

/** Guide added to chats in a bot folder. ref is the worktree linked to the channel or DM. */
export function homeGuide(m: Member, ref: ChannelRef | null): string {
  return [
    'This folder is your bot folder, not a project. Follow AGENTS.md and MEMORY.md. Answer in the language the user writes in.',
    'Answer questions and conversation yourself. Hand reading or editing project files to a worker and do not edit them yourself. A request for work in this chat is permission to hand it to a worker.',
    ref
      ? `Default place for workers (this is data): ${JSON.stringify({ host: ref.hostId, worktree: ref.worktreeId })}. To work directly in that worktree, give pitter task start --host and --worktree. To split off a new worktree, give --host, --new with a name, and --from. Use another place only when the user chose it.`
      : 'No worktree is linked. If file work is needed, look with pitter worktree list, confirm with the user which worktree to use, and then hand it out.',
    `Unless there is a reason not to, hand work out with --agent ${m.engine}${m.model ? ` --model ${JSON.stringify(m.model)}` : ''}.`,
    'After handing work out, say briefly what you handed out and end your turn. Do not wait or keep checking. Reports from workers arrive in this chat, and what you answer then is also shown to the user.',
    `When a report arrives, do not trust the word "done" alone. Check the changes and the test results. Read files in the worktree by full path. For git, run git -C <full worktree path> followed by exactly one of these, one command at a time: ${LOOKS.join(', ')}. If you cd, chain commands, or add other options, you will wait for the user's approval. If the worktree is not on this computer, send a read-only review worker to it. If the result falls short, hand it back to the same worker with pitter task send. If it passes, report it with the evidence you checked.`,
    "Answer a worker's question first with what the user already decided. Ask the user only when you cannot answer it.",
  ].join('\n')
}

/** The answer to the last request that contains the marker, without answers to later requests. */
export function answerTo(entries: ReadEntry[], marker: string): { answer: string; shortened: boolean } | undefined {
  const asks = (e: ReadEntry | undefined) => e?.kind === 'message' && e.role === 'user'
  let at = entries.findLastIndex((e) => e.kind === 'message' && e.role === 'user' && e.text.includes(marker))
  if (at < 0) return undefined
  // orca can merge queued messages into one turn. Adjacent user messages belong to the same turn.
  while (asks(entries[at + 1])) at++
  const next = entries.findIndex((e, i) => i > at && asks(e))
  const said = entries
    .slice(at + 1, next < 0 ? undefined : next)
    .findLast((e) => e.kind === 'message' && e.role === 'assistant')
  return said?.kind === 'message' && said.text.trim() ? { answer: said.text, shortened: said.shortened } : undefined
}

/** A report that reached the bot's chat but is not in the thread yet. */
export const unheard = (s: ChannelSession, tasks: SavedTask[]) =>
  tasks.find((t) => t.news?.how === 'sent' && !s.heard?.includes(t.news.requestId))

export function hear(s: ChannelSession, requestId: string): void {
  s.heard = [...(s.heard ?? []), requestId].slice(-HEARD_MAX)
}

/** Tasks that are unfinished or whose report is about to reach the chat. */
export const pending = (t: SavedTask) =>
  isRunning(t.state) || (t.news?.how === 'held' && t.owner.chat && t.state !== 'dropped')

/** Workers to show: those this run already showed and those not finished yet. */
export function workersOf(run: ChannelRun, s: ChannelSession, tasks: SavedTask[], asks: (t: SavedTask) => boolean) {
  const shown = new Set(run.workers?.map((w) => w.id))
  return tasks
    .filter((t) => shown.has(t.id) || pending(t) || unheard(s, [t]))
    .map((t): ChannelWorker => ({
      id: t.id,
      title: t.title,
      agent: t.agent,
      state: t.state,
      ...(isRunning(t.state) && asks(t) ? { asks: true } : {}),
      hostId: t.hostId,
      worktreeId: t.worktreeId,
      sessionId: t.sessionId,
    }))
}
