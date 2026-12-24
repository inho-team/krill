import * as z from 'zod'
const id = z.string().min(1).max(4096)
const script = z
  .string()
  .max(65536)
  .refine((s) => !s.includes('\0'))
export const HookFields = z.strictObject({
  setupRunPolicy: z.enum(['ask', 'run-by-default', 'skip-by-default']),
  commandSourcePolicy: z.enum(['auto', 'local-only', 'shared-only', 'run-both']),
  setup: script,
  archive: script,
})
export type HookFields = z.infer<typeof HookFields>
export const ReadHooks = z.strictObject({ id, readScripts: z.literal(true) })
export const EditHooks = z.strictObject({
  id,
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  fields: HookFields,
  confirmed: z.literal(true),
})
export type EditHooks = z.infer<typeof EditHooks>
export type HookState = { fields: HookFields; revision: string; sharedFile?: boolean }
