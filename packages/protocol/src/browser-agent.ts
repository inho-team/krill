import * as z from 'zod'

const target = z.string().min(1).max(2000)
const timeout = z.number().int().min(100).max(60_000).optional()
const act = <const D extends string, S extends z.ZodRawShape>(name: D, shape: S) =>
  z.object({ do: z.literal(name), ...shape }).strict()

/** 에이전트가 페이지에 시키는 동작 하나. 스크립트 한 줄이 이것 하나가 된다. */
export const BrowserPageAction = z.discriminatedUnion('do', [
  act('goto', { url: z.string().min(1).max(8192), timeout }),
  act('back', { timeout }),
  act('reload', { timeout }),
  act('click', {
    target,
    button: z.enum(['left', 'right']).optional(),
    count: z.int().min(1).max(3).optional(),
    timeout,
  }),
  act('hover', { target, timeout }),
  act('fill', { target, text: z.string().max(200_000), timeout }),
  act('press', { keys: z.string().min(1).max(50), target: target.optional(), timeout }),
  act('select', { target, values: z.array(z.string().max(2000)).min(1).max(100), timeout }),
  act('scroll', { target: target.optional(), dx: z.number().optional(), dy: z.number().optional(), timeout }),
  act('drag', { from: target, to: target, timeout }),
  act('upload', { target, paths: z.array(z.string().min(1)).min(1).max(20), timeout }),
  act('waitForText', { text: z.string().min(1).max(2000), gone: z.boolean().optional(), timeout }),
  act('waitForSelector', { target, gone: z.boolean().optional(), timeout }),
  act('waitForURL', { url: z.string().min(1).max(8192), timeout }),
  act('evaluate', { code: z.string().min(1).max(200_000) }),
  act('screenshot', { full: z.boolean().optional() }),
  act('snapshot', {
    full: z.boolean().optional(),
    within: target.optional(),
    interactive: z.boolean().optional(),
    max: z.int().min(500).max(100_000).optional(),
  }),
  act('dialog', { accept: z.boolean(), text: z.string().max(2000).optional() }),
])
export type BrowserPageAction = z.infer<typeof BrowserPageAction>

/** 동작 결과. popups는 이 동작으로 열린 새 페이지(p2)다. */
export const BrowserReceipt = z.object({
  value: z.unknown().optional(),
  notes: z.array(z.string()).optional(),
  popups: z.array(z.string()).optional(),
  dialog: z.object({ type: z.string(), message: z.string() }).optional(),
})
export type BrowserReceipt = z.infer<typeof BrowserReceipt>

/** 로그인을 부탁할 사이트(주소나 호스트). 서버가 등록 도메인으로 줄인다. */
const site = z.string().trim().min(1).max(300)
/** 옛 명령이 보내는 KRL-12도 받아 PIT-12로 고친다. */
const ticketKey = z
  .string()
  .regex(/^(?:PIT|KRL)-[1-9]\d*$/)
  .transform((s) => s.replace(/^KRL/, 'PIT'))
/** 에이전트 공간 만들기. me는 부른 에이전트 세션이며 구분용일 뿐 신원 증명이 아니다. */
export const CliBrowserCreate = z
  .object({
    name: z.string().trim().min(1).max(80),
    ticket: ticketKey.optional(),
    me: z.string().max(200).optional(),
    login: site.optional(),
  })
  .strict()
export type CliBrowserCreate = z.infer<typeof CliBrowserCreate>

export const CliBrowserLogin = z.object({ site }).strict()
export const CliBrowserHandoff = z.object({ reason: z.string().trim().min(1).max(300) }).strict()
export const CliBrowserFinish = z.object({ keep: z.boolean().optional() }).strict()
/** 기다리는 시간(초)의 상한. */
export const BROWSER_WAIT_MAX = 280

const pageName = z.string().regex(/^p[1-9]\d*$/)
/** 실행 중인 스크립트가 시키는 일: 페이지를 열거나, 닫거나, 페이지에서 동작한다. */
export const CliBrowserAct = z.union([
  z.object({ open: z.string().min(1).max(8192), timeout }).strict(),
  z.object({ close: pageName }).strict(),
  z.object({ page: pageName, action: BrowserPageAction }).strict(),
])
export type CliBrowserAct = z.infer<typeof CliBrowserAct>

export const CliBrowserPage = z.object({
  page: z.string(),
  url: z.string(),
  title: z.string(),
  opener: z.string().optional(),
  sleeping: z.boolean().optional(),
})
export const CliBrowserSpace = z.object({
  id: z.string(),
  name: z.string(),
  state: z.enum(['agent', 'waiting', 'user', 'interrupted']),
  running: z.boolean(),
  ticket: z.string().optional(),
  pages: z.array(CliBrowserPage),
})
export type CliBrowserSpace = z.infer<typeof CliBrowserSpace>
/** 기다린 결과. 시간이 지났으면 공간이 아직 waiting이나 user다. empty: 허용했지만 저장된 로그인이 없다. */
export const CliBrowserWait = z.object({
  space: CliBrowserSpace,
  answer: z
    .object({
      kind: z.enum(['handoff', 'login', 'permission']),
      site: z.string().optional(),
      empty: z.boolean().optional(),
    })
    .optional(),
})
export type CliBrowserWait = z.infer<typeof CliBrowserWait>
/** 실행을 연 응답의 첫 줄. 연결이 살아 있는 동안이 실행이다. */
export const CliBrowserRun = z.object({ runId: z.string(), space: CliBrowserSpace })
export type CliBrowserRun = z.infer<typeof CliBrowserRun>

export const CliBrowserResult = z.object({
  /** 연 페이지의 이름(open). */
  page: z.string().optional(),
  receipt: BrowserReceipt,
  space: CliBrowserSpace,
})
export type CliBrowserResult = z.infer<typeof CliBrowserResult>
