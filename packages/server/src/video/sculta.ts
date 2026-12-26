// Reads Sculta's responses. Sculta is GPL, so it is not bundled in the app; the one the user installed is started separately (video.ts).
import type { VideoModel } from '@pitter/protocol'
import * as z from 'zod'

/** The version whose response shape was checked. */
export const SCULTA = 'sculta-3d@0.4.7'

const Report = z.object({
  parts: z.record(
    z.string(),
    z.object({ tris: z.number(), size: z.tuple([z.number(), z.number(), z.number()]), watertight: z.boolean() }),
  ),
  warnings: z.array(z.unknown()),
  lint: z.object({
    findings: z.array(z.object({ code: z.string(), message: z.string(), part: z.string().nullish() })),
  }),
})

/**
 * Result of `sculta eval --json`. Failures, parts that are not closed, and warnings are all model errors.
 * fallback is used when Sculta gave no reason.
 */
export function readSculta(
  v: Record<string, unknown> | undefined,
  fallback: string,
): Omit<VideoModel, 'out'> | { error: string } {
  if (v?.ok !== true) return { error: `Model error: ${typeof v?.error === 'string' ? v.error : fallback}` }
  const report = Report.safeParse(v)
  if (!report.success)
    return {
      error: `Could not read the response of sculta eval. It differs from the format checked with ${SCULTA}: ${JSON.stringify(v).slice(0, 500)}`,
    }
  const { parts, warnings, lint } = report.data
  const open = Object.keys(parts).filter((name) => !parts[name]!.watertight)
  if (open.length) return { error: `Model error: parts not closed: ${open.join(', ')}` }
  if (warnings.length)
    return { error: `Model error: ${warnings.map((w) => (typeof w === 'string' ? w : JSON.stringify(w))).join('\n')}` }
  const notes = new Map<string, VideoModel['notes'][number]>()
  for (const f of lint.findings) {
    const note = notes.get(f.code) ?? { code: f.code, message: f.message, parts: [] }
    if (f.part) note.parts.push(f.part)
    notes.set(f.code, note)
  }
  return {
    parts: Object.entries(parts).map(([name, p]) => ({ name, size: p.size, tris: p.tris })),
    notes: [...notes.values()],
  }
}
