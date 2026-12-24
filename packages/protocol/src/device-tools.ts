import * as z from 'zod'
export const ToolPage = z.enum([
  'providers',
  'integrations',
  'permissions',
  'emulator',
  'links',
  'profiles',
  'plugins',
  'ssh',
  'automations',
  'account',
  'mcp',
])
export type ToolPage = z.infer<typeof ToolPage>
export const McpAgent = z.enum([
  'claude',
  'codex',
  'opencode',
  'copilot',
  'pi',
  'amp',
  'grok',
  'cursor',
  'droid',
  'antigravity',
])
const id = z.string().min(1).max(512)
const enabled = z.boolean()
const generation = z.number().int().positive()
export const ToolChange = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pauseProvider'), id, version: id, paused: z.boolean() }),
  z.strictObject({ kind: z.literal('moveProvider'), id, version: id, direction: z.enum(['up', 'down']) }),
  z.strictObject({ kind: z.literal('selectService'), service: z.enum(['linear', 'jira']), id }),
  z.strictObject({ kind: z.literal('stopLink'), id, createdAt: z.string() }),
  z.strictObject({ kind: z.literal('create'), label: z.string().trim().min(1).max(80) }),
  z.strictObject({ kind: z.literal('remove'), id, label: z.string() }),
  z.strictObject({ kind: z.literal('plugin'), id, version: z.string(), enabled }),
  z.strictObject({ kind: z.literal('connect'), id, generation }),
  z.strictObject({ kind: z.literal('schedule'), id, updatedAt: z.number(), enabled }),
  z.strictObject({ kind: z.literal('organization'), id }),
  z.strictObject({ kind: z.literal('agent'), id, agent: McpAgent, enabled }),
  z.strictObject({ kind: z.literal('workspace'), id, target: id.nullable(), enabled }),
  z.strictObject({ kind: z.literal('shared'), id, enabled }),
])
export type ToolChange = z.infer<typeof ToolChange>
type Named = { id: string; name: string }
export type ToolData =
  | {
      page: 'providers'
      items: (Named & {
        version: string
        provider: 'claude' | 'codex' | 'opencode' | 'devin'
        active: boolean
        paused: boolean
        canPause: boolean
        up: boolean
        down: boolean
      })[]
    }
  | { page: 'permissions' | 'emulator'; items: (Named & { state: 'ready' | 'missing' | 'unsupported' | 'locked' })[] }
  | {
      page: 'integrations'
      items: (Named & {
        state: 'configured' | 'unconfigured' | 'unavailable' | 'credentialError'
        choices: Named[]
        selected: string | null
      })[]
    }
  | { page: 'links'; items: (Named & { createdAt: string })[] }
  | { page: 'profiles'; items: (Named & { scope: 'default' | 'isolated' | 'imported'; managed: boolean })[] }
  | { page: 'plugins'; items: (Named & { publisher: string; version: string; status: string; locked: boolean })[] }
  | { page: 'ssh'; items: (Named & { connected: boolean; generation: number })[] }
  | {
      page: 'automations'
      items: (Named & {
        enabled: boolean
        updatedAt: number
        nextRunAt: number | null
        timezone: string
        agentId: string
        locked: boolean
      })[]
    }
  | { page: 'account'; state: string; storage: string; current: string | null; items: Named[] }
  | {
      page: 'mcp'
      items: (Named & {
        transport: 'http' | 'command'
        scope: { later: boolean; projects: (Named & { enabled: boolean })[] } | null
        sharedProcess: boolean
        agentsOff: string[]
        locked: boolean
      })[]
      allowed: string[]
    }
