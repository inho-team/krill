import * as z from 'zod'
const mode = z.enum(['show', 'hide'])
const sourceId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,128}$/)
  .refine((v) => !(v in Object.prototype))
const source = z.strictObject({
  id: sourceId,
  rootPath: z
    .string()
    .min(1)
    .max(4096)
    .refine((v) => v.trim() === v && !/[\r\n\0]/.test(v) && /^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(v)),
})
export const VisibilityFields = z.strictObject({
  sources: z.array(source).max(32),
  builtIn: z.partialRecord(z.enum(['claude', 'gsd']), mode),
  custom: z.record(sourceId, mode).refine((v) => Object.keys(v).length <= 32),
})
export type VisibilityFields = z.infer<typeof VisibilityFields>
export const VisibilityQuery = z.strictObject({ id: z.string().min(1).max(512).optional() })
export const VisibilityEdit = VisibilityQuery.extend({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  fields: VisibilityFields,
})
export type VisibilityEdit = z.infer<typeof VisibilityEdit>
export type VisibilityState = {
  revision: string
  fields: VisibilityFields
  defaults: VisibilityFields
  agent?: 'show' | 'hide'
}
