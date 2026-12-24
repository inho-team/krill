import * as z from 'zod'

export const projectSymbols = [
  'Folder',
  'Code2',
  'SquareTerminal',
  'Bot',
  'Package',
  'Database',
  'Globe',
  'Server',
  'Cpu',
  'Layers',
  'Braces',
  'Rocket',
  'Wrench',
  'Briefcase',
  'Building2',
  'Palette',
  'Gauge',
  'Sparkles',
  'Shapes',
  'Box',
  'House',
] as const
const segmenter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
export const ProjectIcon = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('lucide'), name: z.enum(projectSymbols) }),
  z.strictObject({
    type: z.literal('emoji'),
    emoji: z
      .string()
      .min(1)
      .max(16)
      .refine((v) => v.trim() === v && !/[\r\n\0]/.test(v)),
  }),
  z.strictObject({
    type: z.literal('letters'),
    text: z
      .string()
      .min(1)
      .max(32)
      .refine((v) => {
        const parts = segmenter ? Array.from(segmenter.segment(v)) : Array.from(v, (segment) => ({ segment }))
        return (
          parts.length <= 2 &&
          parts.every(({ segment: s }) => s.length <= 16 && /^[\p{L}\p{N}][\p{L}\p{N}\p{M}\u200C\u200D]*$/u.test(s))
        )
      }),
  }),
  z.strictObject({
    type: z.literal('image'),
    source: z.enum(['upload', 'file']),
    src: z
      .string()
      .max(400 * 1024)
      .regex(/^data:image\/(?:png;base64,iVBORw0KGgo|webp;base64,UklGR)[a-zA-Z0-9+/]+={0,2}$/),
    label: z.string().min(1).max(80).optional(),
  }),
])
export type ProjectIcon = z.infer<typeof ProjectIcon>
