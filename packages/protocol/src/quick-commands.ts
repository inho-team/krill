import * as z from 'zod'

const base = {
  id: z.string().min(1).max(80),
  label: z.string().max(80),
  projectId: z.string().min(1).max(200).nullable(),
}
export const QuickCommand = z.discriminatedUnion('kind', [
  z.strictObject({ ...base, kind: z.literal('terminal'), text: z.string().max(4000), enter: z.boolean() }),
  z.strictObject({ ...base, kind: z.literal('agent'), text: z.string().max(262144), agent: z.string().min(1).max(80) }),
])
export type QuickCommand = z.infer<typeof QuickCommand>
export type QuickLibrary = { items: QuickCommand[]; agents: { id: string; name: string }[] }
export const QuickChange = z
  .strictObject({ before: QuickCommand.nullable(), next: QuickCommand.nullable() })
  .refine(({ before, next }) => {
    if (!next) return !!before
    return (
      (!before || before.id === next.id) &&
      !!next.label.trim() &&
      !!next.text.trim() &&
      (next.kind === 'terminal' ||
        new TextEncoder().encode(JSON.stringify([{ type: 'text', text: next.text }])).length <= 262144)
    )
  })
export type QuickChange = z.infer<typeof QuickChange>
