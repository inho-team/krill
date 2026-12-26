import * as z from 'zod'
export const McpFileAgent = z.enum(['grok', 'cursor', 'droid', 'antigravity'])
const name = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/)
const id = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/)
const target = { id, name }
const source = z
  .string()
  .trim()
  .min(1)
  .max(65536)
  .refine((s) => !s.includes('\0'))
const transport = z.enum(['http', 'command'])
const preview = z.array(z.object({ name, transport })).min(1)
const text = z
  .string()
  .max(4096)
  .refine((s) => !s.includes('\0'))
const key = z.string().min(1).max(256)
const secrets = z
  .array(z.union([z.strictObject({ key, keep: z.literal(true) }), z.strictObject({ key, value: text.min(1) })]))
  .max(64)
const location = z.union([
  z.strictObject({
    url: z
      .url({ protocol: /^https?$/ })
      .max(2048)
      .refine((v) => {
        try {
          const u = new URL(v)
          return !u.username && !u.password
        } catch {
          return false
        }
      }),
  }),
  z.strictObject({
    command: text
      .trim()
      .min(1)
      .max(1024)
      .regex(/^[^\r\n]+$/),
    args: z.array(text).max(64),
  }),
])
const token = z.uuid()
const count = z.number().int().nonnegative()
export const McpFound = z.object({
  key: z.string().min(1).max(512),
  name,
  transport,
  agents: z.array(z.string().min(1).max(64)).max(64),
  removesFrom: z.array(z.string().min(1).max(64)).max(64).optional(),
  projectNames: z.array(z.string()),
  movable: z.boolean(),
})
export const McpSessions = z.object({ count, restartable: count, busy: count })
export const McpOperation = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('catalog') }),
  z.strictObject({
    op: z.literal('catalogAdd'),
    entry: name,
    name,
    site: z
      .string()
      .trim()
      .max(2048)
      .regex(/^[^\p{Cc}]*$/u)
      .optional(),
    credential: z
      .string()
      .trim()
      .min(1)
      .max(4089)
      .regex(/^[^\p{Cc}]+$/u)
      .optional(),
    workspace: z.string().min(1).max(512).optional(),
  }),
  z.strictObject({ op: z.literal('discover') }),
  z.strictObject({ op: z.enum(['move', 'copy']), entry: McpFound }),
  z.strictObject({ op: z.literal('sessions') }),
  z.strictObject({ op: z.literal('restart'), previous: McpSessions }),
  z.strictObject({ op: z.literal('cancelCheck'), token }),
  z.strictObject({ op: z.literal('check'), token, ...target, agent: z.enum(['claude', 'codex']), transport }),
  z.strictObject({ op: z.literal('preview'), source }),
  z.strictObject({
    op: z.literal('add'),
    source,
    preview,
    name: name.optional(),
    workspace: z.string().min(1).max(512).optional(),
  }),
  z.strictObject({ op: z.literal('files'), agent: McpFileAgent, allowed: z.boolean() }),
  z.strictObject({ op: z.enum(['remove', 'details']), ...target }),
  z.strictObject({ op: z.literal('logout'), ...target }),
  z.strictObject({
    op: z.literal('update'),
    ...target,
    version: z.string().regex(/^[a-f0-9]{64}$/),
    newName: name,
    location: location.optional(),
    secrets,
  }),
  z.strictObject({
    op: z.literal('finish'),
    token,
    query: z
      .string()
      .min(1)
      .max(8192)
      .regex(/^[^#\r\n]+$/),
  }),
  z.strictObject({ op: z.literal('login'), ...target, routed: z.literal(true).optional() }),
  z.strictObject({ op: z.literal('waitLogin'), token }),
  z.strictObject({ op: z.literal('cancel'), token }),
])
export type McpOperation = z.infer<typeof McpOperation>
export type McpState = {
  catalogProjects?: { id: string; name: string }[] | null
  found?: z.infer<typeof McpFound>[]
  sessions?: z.infer<typeof McpSessions>
  restarted?: { restarted: number; skipped: number }
  health?: 'sign-in' | 'failed' | 'unconfirmed' | 'clear'
  preview?: { servers: z.infer<typeof preview>; projects: { id: string; name: string }[] | null }
  details?: { version: string; keys: { key: string; configured: boolean }[] }
  login?: { routed?: boolean; token: string; authorizationUrl: string; redirectUri: string; expiresAt: number }
  loginFailed?: boolean
}
// The address the browser returned to is not sent itself.
export function mcpReturnQuery(pasted: string, login: { authorizationUrl: string; redirectUri: string }) {
  try {
    const url = new URL(pasted.trim()),
      expected = new URL(login.redirectUri)
    const state = new URL(login.authorizationUrl).searchParams.get('state')
    const keys = Array.from(url.searchParams.keys())
    if (
      !state ||
      url.origin !== expected.origin ||
      url.pathname !== expected.pathname ||
      url.hash ||
      url.username ||
      url.password ||
      new Set(keys).size !== keys.length ||
      url.searchParams.get('state') !== state
    )
      return null
    return url.search.slice(1)
  } catch {
    return null
  }
}
