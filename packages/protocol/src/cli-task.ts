import * as z from 'zod'
import { CliSender, oneLine } from './cli.js'

/** State of assigned work. done, not_done and question are marks written by the assignee, not results that Pitter checked. halted means the assigner stopped it, and retried means it was assigned again as a new task. */
export const CLI_TASK_STATES = [
  'starting',
  'working',
  'done',
  'not_done',
  'question',
  'stopped',
  'failed',
  'closed',
  'dropped',
  'halted',
  'retried',
] as const
export type CliTaskState = (typeof CLI_TASK_STATES)[number]

/** A name that git does not read as an option. */
export const gitName = oneLine(200).refine((s) => !s.startsWith('-') && s.trim() !== '', 'The name is invalid.')
const body = z.string().refine((s) => s.trim() !== '', 'The body is empty.')

/** Assigns one piece of work. Without both worktreeId and fresh, it runs in the caller's current worktree. */
export const CliTaskStart = z
  .object({
    requestId: z.uuid(),
    title: oneLine(200).refine((s) => s.trim() !== '', 'The title is empty.'),
    body,
    agent: z.string().min(1),
    model: oneLine(200).optional(),
    /** Reasoning effort. Given together with a model. */
    effort: oneLine(100).optional(),
    host: z.string().min(1).optional(),
    worktreeId: z.string().min(1).optional(),
    /** A new worktree. It branches off base in the repository of from (or the branch of from if base is absent). */
    fresh: z
      .object({ name: gitName, from: z.string().min(1).optional(), base: gitName.optional() })
      .strict()
      .optional(),
    from: CliSender,
  })
  .strict()
  .refine((t) => !t.worktreeId || !t.fresh, 'Either choose a worktree or create a new one, not both.')
  .refine((t) => !t.effort || t.model, 'Effort must be given together with a model.')
export type CliTaskStart = z.infer<typeof CliTaskStart>

export const CliTaskSend = z.object({ requestId: z.uuid(), body, from: CliSender }).strict()
export type CliTaskSend = z.infer<typeof CliTaskSend>

/** Assigns the work again in a new chat in the same worktree. Values not given are taken from the previous task. */
export const CliTaskRetry = z
  .object({
    requestId: z.uuid(),
    body: body.optional(),
    agent: z.string().min(1).optional(),
    model: oneLine(200).optional(),
    effort: oneLine(100).optional(),
    from: CliSender,
  })
  .strict()
export type CliTaskRetry = z.infer<typeof CliTaskRetry>

export const CliTask = z.object({
  id: z.string(),
  title: z.string(),
  agent: z.string(),
  state: z.enum(CLI_TASK_STATES),
  /** How it looks right now. attention: waiting for a person. unknown: the device cannot be asked. */
  now: z.enum(['ok', 'attention', 'unknown']),
  hostId: z.string(),
  host: z.string(),
  worktreeId: z.string().nullable(),
  /** Pitter created this worktree. */
  made: z.boolean(),
  sessionId: z.string(),
  effort: z.string().optional(),
  /** The assigned chat was closed with task close. */
  chatClosed: z.boolean().optional(),
  /** The tasks before and after a reassignment. */
  retryOf: z.string().optional(),
  retriedBy: z.string().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
  /** The latest news. held: not delivered to the assigning chat yet. */
  news: z
    .object({
      state: z.enum(CLI_TASK_STATES),
      answer: z.string().nullable(),
      cut: z.boolean(),
      held: z.boolean(),
    })
    .nullable(),
})
export type CliTask = z.infer<typeof CliTask>

export const CliTaskStarted = z.object({
  task: CliTask,
  /** wait: the assigning chat cannot be notified, so the caller has to wait with a command. */
  tell: z.enum(['chat', 'wait']),
  /** Number of uncommitted changes missing from the new worktree. null if they could not be counted. */
  left: z.number().nullable(),
  setupSkipped: z.boolean(),
  baseChanged: z.boolean(),
})
export type CliTaskStarted = z.infer<typeof CliTaskStarted>

export const CliTaskStopped = z.object({
  task: CliTask,
  /** halted: confirmed that it stopped. settled: the turn had already ended before the stop. idle: there was no turn to stop. unconfirmed: the stop was sent but not confirmed. */
  outcome: z.enum(['halted', 'settled', 'idle', 'unconfirmed']),
  /** The last text sent is still queued. It runs together with the next text that is sent. */
  queued: z.boolean(),
})
export type CliTaskStopped = z.infer<typeof CliTaskStopped>
