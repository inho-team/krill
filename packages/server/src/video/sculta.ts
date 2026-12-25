// Sculta의 응답을 읽는다. Sculta는 GPL이라 앱에 넣지 않고, 사용자가 설치한 것을 따로 띄운다(video.ts).
import type { VideoModel } from '@pitter/protocol'
import * as z from 'zod'

/** 응답 모양을 확인한 버전. */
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
 * `sculta eval --json`의 결과. 실패, 닫히지 않은 부품, 경고는 모두 모델 오류다.
 * fallback은 Sculta가 이유를 주지 않았을 때 쓴다.
 */
export function readSculta(
  v: Record<string, unknown> | undefined,
  fallback: string,
): Omit<VideoModel, 'out'> | { error: string } {
  if (v?.ok !== true) return { error: `모델 오류: ${typeof v?.error === 'string' ? v.error : fallback}` }
  const report = Report.safeParse(v)
  if (!report.success)
    return {
      error: `sculta eval의 응답을 읽지 못했다. ${SCULTA}에서 확인한 형식과 다르다: ${JSON.stringify(v).slice(0, 500)}`,
    }
  const { parts, warnings, lint } = report.data
  const open = Object.keys(parts).filter((name) => !parts[name]!.watertight)
  if (open.length) return { error: `모델 오류: 닫히지 않은 부품: ${open.join(', ')}` }
  if (warnings.length)
    return { error: `모델 오류: ${warnings.map((w) => (typeof w === 'string' ? w : JSON.stringify(w))).join('\n')}` }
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
