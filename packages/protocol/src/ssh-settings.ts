import * as z from 'zod'

const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\r\n\0]+$/)
    .refine((s) => !s.includes('PRIVATE KEY-----'))
const endpoint = line(512).refine((s) => !/^[-]|[\s@/\\?#]/.test(s))
export const SshFields = z.strictObject({
  label: line(200),
  host: endpoint,
  configHost: endpoint.optional(),
  port: z.number().int().min(1).max(65535),
  username: z
    .string()
    .trim()
    .max(200)
    .regex(/^[^\r\n\0]*$/),
  identityFile: line(4096).optional(),
  identityAgent: line(4096).optional(),
  identitiesOnly: z.boolean().optional(),
  gssapiAuthentication: z.boolean().optional(),
  jumpHost: line(1024).optional(),
  proxyCommand: line(4096).optional(),
  relayGracePeriodSeconds: z
    .number()
    .int()
    .max(604800)
    .refine((n) => n === 0 || n >= 60)
    .optional(),
  systemSshConnectionReuse: z.boolean().optional(),
  systemSshProxyConnectionReuse: z.boolean().optional(),
  remoteRuntime: z.enum(['legacy', 'pinned-node']).optional(),
  allowRemoteCliControl: z.boolean(),
})
export type SshFields = z.infer<typeof SshFields>
export const SshStatus = z.enum([
  'disconnected',
  'connecting',
  'auth-failed',
  'deploying-relay',
  'connected',
  'reconnecting',
  'reconnection-failed',
  'error',
])
export const SshPlatform = z.enum(['linux', 'darwin', 'win32'])
const ref = { id: line(512), generation: z.number().int().positive() }
const revision = z.string().regex(/^[0-9a-f]{64}$/)
export const sshChanges = [
  z.strictObject({ kind: z.literal('sshInspect'), ...ref }),
  z.strictObject({ kind: z.literal('sshState'), id: ref.id }),
  z.strictObject({ kind: z.literal('sshAdd'), target: SshFields }),
  z.strictObject({ kind: z.literal('sshUpdate'), ...ref, revision, target: SshFields, clearProxy: z.boolean() }),
  z.strictObject({ kind: z.literal('sshRemove'), ...ref, revision }),
] as const
export type SshDetail = {
  id: string
  generation: number
  revision: string
  target: Omit<SshFields, 'proxyCommand'>
  hasProxy: boolean
  imported: boolean
}
export type SshPage = {
  page: 'ssh'
  items: {
    id: string
    name: string
    generation?: number | undefined
    connected: boolean
    managedServer?: boolean | undefined
    connectionStatus?: z.infer<typeof SshStatus> | undefined
    remotePlatform?: z.infer<typeof SshPlatform> | undefined
  }[]
  detail?: SshDetail
  diagnostics?: {
    id: string
    status: z.infer<typeof SshStatus> | null
    attempt: number
    platform?: z.infer<typeof SshPlatform> | undefined
    folderDownload?: boolean | undefined
  }
}
