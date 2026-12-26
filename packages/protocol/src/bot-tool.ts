import * as z from 'zod'

// Tools made by bots (design: pitter-bot-tools). The server, the CLI and the screen check the folder with the same rules.

export const TOOL_MAX_FILES = 32
export const TOOL_MAX_BYTES = 256 * 1024
/** Number of tools one bot can have. */
export const TOOL_MAX_PER_BOT = 32
/** Number of versions kept per tool. */
export const TOOL_KEEP_VERSIONS = 10
/** Number of other bots' tools that can be assigned to one bot. */
export const TOOL_MAX_ASSIGNED = 16
export const TOOL_MANIFEST = 'tool.json'

export const ToolName = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)
/** How a command refers to a tool. If several assigned tools share a name, `name@first 8 characters of the ID` tells them apart. */
export const ToolRef = z.string().regex(/^[a-z][a-z0-9-]{0,39}(@[0-9a-f]{8})?$/)

/** Relative path inside the folder. The allowed characters are narrow so that the meaning does not differ between devices. */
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
    /** The program and its arguments. The first value is a name looked up in PATH, and no shell is involved. */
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
      .refine((r) => /^[A-Za-z0-9._+-]+$/.test(r[0] ?? ''), 'The first value must be a program name'),
  })
  .strict()
export type ToolManifest = z.infer<typeof ToolManifest>

export const ToolFiles = z.record(z.string(), z.string())
export type ToolFiles = z.infer<typeof ToolFiles>

/** The uploaded folder cannot be accepted. The reason is shown to the bot as is. */
export class ToolRefused extends Error {}

// Common token shapes. Keeps values that a bot included by mistake out of the DB and the screen.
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

/** Checks the rules for a tool folder and returns its manifest. */
export function checkToolFiles(files: ToolFiles): ToolManifest {
  const paths = Object.keys(files)
  if (paths.length > TOOL_MAX_FILES) throw new ToolRefused(`More than ${TOOL_MAX_FILES} files.`)
  const seen = new Set<string>()
  let total = 0
  for (const p of paths) {
    if (!safeToolPath(p)) throw new ToolRefused(`Path not allowed: ${p.slice(0, 80)}`)
    if (seen.has(p.toLowerCase())) throw new ToolRefused(`Paths differ only in case: ${p}`)
    seen.add(p.toLowerCase())
    const text = files[p]!
    if (text.includes('\0')) throw new ToolRefused(`Not a text file: ${p}`)
    if (looksSecret(text))
      throw new ToolRefused(`Contains a value that looks like a token or key: ${p}. Remove it and upload again.`)
    total += bytes(text)
  }
  if (total > TOOL_MAX_BYTES) throw new ToolRefused(`The files add up to more than ${TOOL_MAX_BYTES / 1024}KB.`)
  const raw = files[TOOL_MANIFEST]
  if (raw === undefined) throw new ToolRefused(`${TOOL_MANIFEST} is missing.`)
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new ToolRefused(`${TOOL_MANIFEST} is not JSON.`)
  }
  const parsed = ToolManifest.safeParse(data)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new ToolRefused(
      `Check ${issue?.path.join('.') || 'the contents'} in ${TOOL_MANIFEST} (name, description, run).`,
    )
  }
  return parsed.data
}

/** The text to hash. The same contents give the same text regardless of path order. */
export const toolCanonical = (files: ToolFiles) =>
  JSON.stringify(
    Object.keys(files)
      .sort()
      .map((p) => [p, files[p]]),
  )

export const TOOL_STATES = ['pending', 'approved', 'rejected'] as const
export type ToolState = (typeof TOOL_STATES)[number]

/** A version as given to the screen. File contents are fetched separately. */
export type BotToolVersion = {
  n: number
  hash: string
  state: ToolState
  description: string
  usage?: string | undefined
  run: string[]
  /** Why it was rejected. */
  reason?: string | undefined
  at: number
  /** When it was approved or rejected. */
  decidedAt?: number | undefined
}

export type BotTool = {
  id: string
  /** The member that made it. null if the member was deleted. */
  ownerId: string | null
  name: string
  /** The user turned it off. It does not run. */
  off: boolean
  /** Number of the version that runs. */
  approved: number | null
  /** Number of the version for the user to review. */
  pending: number | null
  versions: BotToolVersion[]
  /** Other members it is assigned to. They cannot edit it. */
  sharedWith?: string[] | undefined
  createdAt: number
}
export type BotToolsSnapshot = { revision: number; tools: BotTool[] }

const id = z.string().min(1).max(128)
const n = z.int().min(1)
export const BotToolAction = z.discriminatedUnion('kind', [
  // Points to the version seen on screen by its hash. A version uploaded again in the meantime is not approved.
  z.object({ kind: z.literal('approve'), id, n, hash: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
  z.object({ kind: z.literal('reject'), id, n, reason: z.string().trim().max(300).optional() }).strict(),
  z.object({ kind: z.literal('off'), id, off: z.boolean() }).strict(),
  z.object({ kind: z.literal('delete'), id }).strict(),
  // Assigns it to another bot or takes it back.
  z.object({ kind: z.literal('share'), id, memberId: id, on: z.boolean() }).strict(),
  // Goes back to a version that was approved before.
  z.object({ kind: z.literal('restore'), id, n }).strict(),
  // Hands a tool without an owner over to a bot.
  z.object({ kind: z.literal('transfer'), id, ownerId: id }).strict(),
])
export type BotToolAction = z.infer<typeof BotToolAction>

// CLI routes

export const CliToolState = z.enum(['approved', 'pending', 'rejected', 'off'])
export const CliTool = z.object({
  name: ToolName,
  /** The word to use with run and show. For your own tools it equals the name. */
  ref: ToolRef,
  /** Name of the bot that made it. null for your own tools. */
  owner: z.string().nullable(),
  /** Can be run now. */
  runnable: z.boolean(),
  state: CliToolState,
  description: z.string(),
  usage: z.string().nullable(),
  /** The version that runs. */
  approved: z.number().nullable(),
  /** The version waiting for approval. */
  pending: z.number().nullable(),
  /** The reason, when the most recent version was rejected. */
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
