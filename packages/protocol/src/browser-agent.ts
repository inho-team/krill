import * as z from 'zod'

const target = z.string().min(1).max(2000)
const timeout = z.number().int().min(100).max(60_000).optional()
const act = <const D extends string, S extends z.ZodRawShape>(name: D, shape: S) =>
  z.object({ do: z.literal(name), ...shape }).strict()

/** One action the agent tells the page to do. One line of a script becomes one of these. */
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

/** Result of an action. popups are new pages (p2) opened by this action. */
export const BrowserReceipt = z.object({
  value: z.unknown().optional(),
  notes: z.array(z.string()).optional(),
  popups: z.array(z.string()).optional(),
  dialog: z.object({ type: z.string(), message: z.string() }).optional(),
})
export type BrowserReceipt = z.infer<typeof BrowserReceipt>

/** The site to ask a login for (address or host). The server reduces it to the registrable domain. */
const site = z.string().trim().min(1).max(300)
/** Also accepts KRL-12 sent by old commands and corrects it to PIT-12. */
const ticketKey = z
  .string()
  .regex(/^(?:PIT|KRL)-[1-9]\d*$/)
  .transform((s) => s.replace(/^KRL/, 'PIT'))
/** Creates an agent space. me is the calling agent session, only for telling callers apart, not proof of identity. */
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
/** Upper limit of the waiting time (seconds). */
export const BROWSER_WAIT_MAX = 280

const pageName = z.string().regex(/^p[1-9]\d*$/)
/** What a running script tells it to do: open a page, close one, or act on a page. */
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
/** Result of waiting. If time ran out, the space is still waiting or user. empty: allowed, but there is no saved login. */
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
/** First line of the response that opened the run. The run lasts as long as the connection is alive. */
export const CliBrowserRun = z.object({ runId: z.string(), space: CliBrowserSpace })
export type CliBrowserRun = z.infer<typeof CliBrowserRun>

export const CliBrowserResult = z.object({
  /** Name of the opened page (open). */
  page: z.string().optional(),
  receipt: BrowserReceipt,
  space: CliBrowserSpace,
})
export type CliBrowserResult = z.infer<typeof CliBrowserResult>
