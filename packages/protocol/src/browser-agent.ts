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
  act('click', { target, button: z.enum(['left', 'right']).optional(), count: z.int().min(1).max(3).optional(), timeout }),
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
