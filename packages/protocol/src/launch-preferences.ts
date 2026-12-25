import { PermissionMode } from './composer.js'
import * as z from 'zod'
const agent = z.string().regex(/^[a-z][a-z0-9-]{0,64}$/)
const optionValue = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/i)
export type LaunchModelMenu = {
  source: 'device' | 'builtin'
  models: { id: string; label: string }[]
  options: {
    key: 'effort' | 'fastMode' | 'thinking' | 'serviceTier'
    route: 'terminals' | 'chats' | null
    choices: { value: string; label: string }[]
    current: string | null
  }[]
}
export const LaunchEdit = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('default'), agent: agent.nullable() }),
  z.strictObject({ kind: z.literal('availability'), agent, enabled: z.boolean() }),
  z.strictObject({
    kind: z.literal('model'),
    agent,
    model: z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9._:/-]{0,127}$/i)
      .nullable(),
  }),
  z.strictObject({
    kind: z.literal('effort'),
    agent,
    effort: optionValue.nullable(),
  }),
  z.strictObject({
    kind: z.literal('option'),
    agent,
    key: z.enum(['fastMode', 'thinking', 'serviceTier']),
    value: optionValue.nullable(),
  }),
])
export type LaunchEdit = z.infer<typeof LaunchEdit>
export type LaunchState = {
  defaultAgent: string | null
  canChoose: boolean
  agents: {
    id: string
    name: string
    enabled: boolean
    model: string | null
    effort: string | null
    menu?: LaunchModelMenu
  }[]
}

export const LaunchPermission = z.enum(['own', 'ask', 'accept-edits', 'auto', 'full-access'])
export type LaunchPermission = z.infer<typeof LaunchPermission>
export const LaunchAgent = agent
const name = z
  .string()
  .max(256)
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
  .refine((n) => !['__proto__', 'prototype', 'constructor'].includes(n))
const value = z
  .string()
  .max(8192)
  .refine((s) => !s.includes('\0'))
const confirmed = { agent, revision: z.string().regex(/^[a-f0-9]{64}$/), confirmed: z.literal(true) }
export const LaunchDetailEdit = z.discriminatedUnion('kind', [
  z.strictObject({ ...confirmed, kind: z.literal('defaultPermission'), choice: LaunchPermission }),
  z.strictObject({
    ...confirmed,
    kind: z.literal('agentPermission'),
    choice: LaunchPermission.or(z.literal('default')),
  }),
  z.strictObject({ ...confirmed, kind: z.literal('command'), value }),
  z.strictObject({ ...confirmed, kind: z.literal('arguments'), value }),
  z.strictObject({ ...confirmed, kind: z.literal('setVariable'), name, value }),
  z.strictObject({ ...confirmed, kind: z.literal('removeVariable'), name }),
])
export type LaunchDetailEdit = z.infer<typeof LaunchDetailEdit>
export type LaunchDetails = {
  agent: string
  revision: string
  permissions?: { base: LaunchPermission; override: LaunchPermission | 'default'; supported: LaunchPermission[] }
  command?: boolean
  arguments?: boolean
  variables?: string[]
}

export type ChatPermissions =
  | {
      kind: 'agents'
      rows: { agent: string; name: string; choice: LaunchPermission; fellBackFrom: PermissionMode | null }[]
    }
  | { kind: 'legacy'; mode: PermissionMode }
  | { kind: 'unavailable' }
export const ChangeChatPermission = z.strictObject({
  before: PermissionMode,
  mode: PermissionMode,
  confirmed: z.literal(true),
})
export type ChangeChatPermission = z.infer<typeof ChangeChatPermission>
