import * as z from 'zod'
import { CliSender, oneLine } from './cli.js'

/** 맡긴 일의 상태. done·not_done·question은 맡은 쪽이 적은 표시이고 krill이 검사한 결과가 아니다. */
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
] as const
export type CliTaskState = (typeof CLI_TASK_STATES)[number]

/** git 옵션으로 읽히지 않는 이름. */
export const gitName = oneLine(200).refine((s) => !s.startsWith('-') && s.trim() !== '', '이름이 잘못됐다.')
const body = z.string().refine((s) => s.trim() !== '', '본문이 비어 있다.')

/** 일 하나를 맡긴다. worktreeId와 fresh가 모두 없으면 부른 쪽의 지금 워크트리에서 한다. */
export const CliTaskStart = z
  .object({
    requestId: z.uuid(),
    title: oneLine(200).refine((s) => s.trim() !== '', '제목이 비어 있다.'),
    body,
    agent: z.string().min(1),
    model: oneLine(200).optional(),
    host: z.string().min(1).optional(),
    worktreeId: z.string().min(1).optional(),
    /** 새 워크트리. from의 저장소에서 base(없으면 from의 브랜치)로부터 갈라진다. */
    fresh: z
      .object({ name: gitName, from: z.string().min(1).optional(), base: gitName.optional() })
      .strict()
      .optional(),
    from: CliSender,
  })
  .strict()
  .refine((t) => !t.worktreeId || !t.fresh, '워크트리를 정하거나 새로 만드는 것 중 하나만 된다.')
export type CliTaskStart = z.infer<typeof CliTaskStart>

export const CliTaskSend = z.object({ requestId: z.uuid(), body, from: CliSender }).strict()
export type CliTaskSend = z.infer<typeof CliTaskSend>

export const CliTask = z.object({
  id: z.string(),
  title: z.string(),
  agent: z.string(),
  state: z.enum(CLI_TASK_STATES),
  /** 지금 본 모습. attention: 사람을 기다린다. unknown: 기기에 물어보지 못한다. */
  now: z.enum(['ok', 'attention', 'unknown']),
  hostId: z.string(),
  host: z.string(),
  worktreeId: z.string().nullable(),
  /** krill이 만든 워크트리다. */
  made: z.boolean(),
  sessionId: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  /** 마지막 소식. held: 아직 맡긴 채팅에 알리지 못했다. */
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
  /** wait: 맡긴 채팅에 알릴 수 없어 명령으로 기다려야 한다. */
  tell: z.enum(['chat', 'wait']),
  /** 새 워크트리에 빠진, 커밋하지 않은 변경의 수. 세지 못했으면 null. */
  left: z.number().nullable(),
  setupSkipped: z.boolean(),
  baseChanged: z.boolean(),
})
export type CliTaskStarted = z.infer<typeof CliTaskStarted>
