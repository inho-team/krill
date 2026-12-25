import * as z from 'zod'

// 봇이 만든 도구(설계: pitter-bot-tools). 서버, 명령, 화면이 같은 규칙으로 폴더를 검사한다.

export const TOOL_MAX_FILES = 32
export const TOOL_MAX_BYTES = 256 * 1024
/** 봇 하나가 가질 수 있는 도구 수. */
export const TOOL_MAX_PER_BOT = 32
/** 도구마다 남기는 판 수. */
export const TOOL_KEEP_VERSIONS = 10
/** 봇 하나가 배정받을 수 있는 다른 봇의 도구 수. */
export const TOOL_MAX_ASSIGNED = 16
export const TOOL_MANIFEST = 'tool.json'

export const ToolName = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)
/** 명령에서 도구를 가리키는 말. 같은 이름을 여럿 배정받았으면 `이름@ID 앞 8자`로 가린다. */
export const ToolRef = z.string().regex(/^[a-z][a-z0-9-]{0,39}(@[0-9a-f]{8})?$/)

/** 폴더 안의 상대 경로. 기기마다 뜻이 달라지지 않게 글자를 좁힌다. */
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/
export const safeToolPath = (p: string) =>
  p.length <= 160 && p.split('/').length <= 5 && p.split('/').every((s) => SEGMENT.test(s) && !s.endsWith('.'))

const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\r\n\0]*$/)

export const ToolManifest = z
  .object({
    name: ToolName,
    description: line(300),
    usage: line(500).optional(),
    /** 프로그램과 인자. 첫 값은 PATH에서 찾는 이름이고 셸을 거치지 않는다. */
    run: z
      .array(
        z
          .string()
          .min(1)
          .max(200)
          .regex(/^[^\0\r\n]*$/),
      )
      .min(1)
      .max(16)
      .refine((r) => /^[A-Za-z0-9._+-]+$/.test(r[0] ?? ''), '첫 값은 프로그램 이름이어야 한다'),
  })
  .strict()
export type ToolManifest = z.infer<typeof ToolManifest>

export const ToolFiles = z.record(z.string(), z.string())
export type ToolFiles = z.infer<typeof ToolFiles>

/** 올린 폴더를 받을 수 없다. 이유를 봇에게 그대로 보여 준다. */
export class ToolRefused extends Error {}

// 흔한 토큰 모양. 봇이 실수로 넣은 값을 DB와 화면에 남기지 않는다.
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
]

export const looksSecret = (text: string): boolean => SECRETS.some((s) => s.test(text))

const bytes = (s: string) => new TextEncoder().encode(s).length

/** 도구 폴더의 규칙을 확인하고 설명 파일을 돌려준다. */
export function checkToolFiles(files: ToolFiles): ToolManifest {
  const paths = Object.keys(files)
  if (paths.length > TOOL_MAX_FILES) throw new ToolRefused(`파일이 ${TOOL_MAX_FILES}개를 넘는다.`)
  const seen = new Set<string>()
  let total = 0
  for (const p of paths) {
    if (!safeToolPath(p)) throw new ToolRefused(`받을 수 없는 경로다: ${p.slice(0, 80)}`)
    if (seen.has(p.toLowerCase())) throw new ToolRefused(`대소문자만 다른 경로가 있다: ${p}`)
    seen.add(p.toLowerCase())
    const text = files[p]!
    if (text.includes('\0')) throw new ToolRefused(`글 파일이 아니다: ${p}`)
    if (looksSecret(text)) throw new ToolRefused(`토큰이나 키로 보이는 값이 있다: ${p}. 빼고 다시 올린다.`)
    total += bytes(text)
  }
  if (total > TOOL_MAX_BYTES) throw new ToolRefused(`파일을 합쳐 ${TOOL_MAX_BYTES / 1024}KB를 넘는다.`)
  const raw = files[TOOL_MANIFEST]
  if (raw === undefined) throw new ToolRefused(`${TOOL_MANIFEST}이 없다.`)
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new ToolRefused(`${TOOL_MANIFEST}이 JSON이 아니다.`)
  }
  const parsed = ToolManifest.safeParse(data)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new ToolRefused(`${TOOL_MANIFEST}의 ${issue?.path.join('.') || '내용'}을 확인한다(name, description, run).`)
  }
  return parsed.data
}

/** 해시를 낼 글. 경로 순서와 무관하게 같은 내용이면 같다. */
export const toolCanonical = (files: ToolFiles) =>
  JSON.stringify(
    Object.keys(files)
      .sort()
      .map((p) => [p, files[p]]),
  )

export const TOOL_STATES = ['pending', 'approved', 'rejected'] as const
export type ToolState = (typeof TOOL_STATES)[number]

/** 화면에 주는 판. 파일 내용은 따로 받는다. */
export type BotToolVersion = {
  n: number
  hash: string
  state: ToolState
  description: string
  usage?: string | undefined
  run: string[]
  /** 거절한 이유. */
  reason?: string | undefined
  at: number
  /** 승인하거나 거절한 시각. */
  decidedAt?: number | undefined
}

export type BotTool = {
  id: string
  /** 만든 팀원. 팀원을 지웠으면 null. */
  ownerId: string | null
  name: string
  /** 사용자가 껐다. 실행되지 않는다. */
  off: boolean
  /** 실행되는 판의 번호. */
  approved: number | null
  /** 사용자가 볼 판의 번호. */
  pending: number | null
  versions: BotToolVersion[]
  /** 배정받아 쓰는 다른 팀원. 고치지는 못한다. */
  sharedWith?: string[] | undefined
  createdAt: number
}
export type BotToolsSnapshot = { revision: number; tools: BotTool[] }

const id = z.string().min(1).max(128)
const n = z.int().min(1)
export const BotToolAction = z.discriminatedUnion('kind', [
  // 화면에서 본 판을 해시로 가리킨다. 그 사이 다시 올라온 판을 승인하지 않는다.
  z.object({ kind: z.literal('approve'), id, n, hash: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
  z.object({ kind: z.literal('reject'), id, n, reason: z.string().trim().max(300).optional() }).strict(),
  z.object({ kind: z.literal('off'), id, off: z.boolean() }).strict(),
  z.object({ kind: z.literal('delete'), id }).strict(),
  // 다른 봇에게 배정하거나 거둔다.
  z.object({ kind: z.literal('share'), id, memberId: id, on: z.boolean() }).strict(),
  // 전에 승인한 판으로 되돌린다.
  z.object({ kind: z.literal('restore'), id, n }).strict(),
  // 주인 없는 도구를 봇에게 넘긴다.
  z.object({ kind: z.literal('transfer'), id, ownerId: id }).strict(),
])
export type BotToolAction = z.infer<typeof BotToolAction>

// 명령 경로

export const CliToolState = z.enum(['approved', 'pending', 'rejected', 'off'])
export const CliTool = z.object({
  name: ToolName,
  /** run과 show에 쓸 말. 내 도구는 이름과 같다. */
  ref: ToolRef,
  /** 만든 봇의 이름. 내 도구면 null. */
  owner: z.string().nullable(),
  /** 지금 실행할 수 있다. */
  runnable: z.boolean(),
  state: CliToolState,
  description: z.string(),
  usage: z.string().nullable(),
  /** 실행되는 판. */
  approved: z.number().nullable(),
  /** 승인을 기다리는 판. */
  pending: z.number().nullable(),
  /** 가장 최근 판이 거절됐을 때의 이유. */
  reason: z.string().nullable(),
})
export type CliTool = z.infer<typeof CliTool>

const me = z.string().min(1).max(256)
export const CliToolSave = z.object({ me, files: ToolFiles }).strict()
export type CliToolSave = z.infer<typeof CliToolSave>
export const CliToolSaved = z.object({ tool: CliTool, n: z.number(), same: z.boolean() })
export type CliToolSaved = z.infer<typeof CliToolSaved>
export const CliToolSource = z.object({
  name: ToolName,
  n: z.number(),
  hash: z.string(),
  run: z.array(z.string()),
  files: ToolFiles,
})
export type CliToolSource = z.infer<typeof CliToolSource>
