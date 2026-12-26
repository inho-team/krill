import { createHash } from 'node:crypto'
import type { ToolChange, ToolData } from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

const providers = ['claude', 'codex', 'opencode', 'devin'] as const
const titles = { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode', devin: 'Devin' }
const str = z.string()
const group = z.object({
  activeAccountId: str.nullish(),
  activeAccountIdsByRuntime: z.object({ host: str.nullable() }).optional(),
  accounts: z.array(
    z.object({
      id: str.min(1),
      displayName: str.nullish(),
      label: str.nullish(),
      managedAuthRuntime: str.optional(),
      managedHomeRuntime: str.optional(),
    }),
  ),
})
const snapshot = z.object({ claude: group, codex: group, opencode: group.optional(), devin: group.optional() })
const prefs = z.object({
  settings: z.object({
    hostSettingWrites: z.array(str).optional(),
    providerAccountOrder: z.record(str, z.array(str)).optional(),
    pausedAccounts: z.record(str, z.array(str)).optional(),
  }),
})
function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}
type Page = Extract<ToolData, { page: 'providers' }>
type Change = Extract<ToolChange, { kind: 'pauseProvider' | 'moveProvider' }>
async function read(conn: OrcaConnection) {
  const [accounts, { settings }] = await Promise.all([
    callOrca(conn, 'accounts.list', { refreshUsage: false }, snapshot),
    callOrca(conn, 'settings.get', undefined, prefs),
  ])
  const allowed = settings.hostSettingWrites ?? []
  const items: Page['items'] = []
  const refs = new Map<string, { raw: string; order: string[]; paused: string[]; adjacent: number[] }>()
  for (const provider of providers) {
    const group = accounts[provider]
    if (!group) continue
    const records = new Map(group.accounts.map((a) => [a.id, a]))
    if (records.size !== group.accounts.length) throw new Error('Duplicate account IDs.')
    const ordered = provider === 'claude' || provider === 'codex'
    const saved = ordered ? (settings.providerAccountOrder?.[provider] ?? []) : []
    const order = [...new Set([...saved, ...records.keys()])].filter((id) => records.has(id))
    const paused = settings.pausedAccounts?.[provider] ?? []
    // Shows only accounts that belong to the host. Reordering keeps the WSL positions.
    const host = order.filter((id) => {
      const a = records.get(id)!
      return (a.managedAuthRuntime ?? a.managedHomeRuntime ?? 'host') === 'host'
    })
    const version = digest([provider, order, paused, host])
    const addAccount = (raw: string, n: number) => {
      const account = records.get(raw)!
      const id = digest([provider, raw])
      const alias = (account.displayName ?? account.label ?? '').trim()
      const name = alias && !alias.includes('@') ? alias : titles[provider] + ' · ' + id.slice(0, 6)
      const canMove = ordered && !!settings.providerAccountOrder && allowed.includes('providerAccountOrder')
      const active = group.activeAccountIdsByRuntime ? group.activeAccountIdsByRuntime.host : group.activeAccountId
      items.push({
        id,
        name,
        version,
        provider,
        active: active === raw,
        paused: paused.includes(raw),
        canPause: !!settings.pausedAccounts && allowed.includes('pausedAccounts'),
        up: canMove && n > 0,
        down: canMove && n + 1 < host.length,
      })
      refs.set(id, {
        raw,
        order,
        paused,
        adjacent: [n > 0 ? order.indexOf(host[n - 1]!) : -1, n + 1 < host.length ? order.indexOf(host[n + 1]!) : -1],
      })
    }
    host.forEach(addAccount)
  }
  return { items, refs }
}
export async function providerPage(conn: OrcaConnection): Promise<Page> {
  return { page: 'providers', items: (await read(conn)).items }
}
export async function changeProvider(conn: OrcaConnection, e: Change) {
  const { items, refs } = await read(conn)
  const item = items.find((i) => i.id === e.id)
  const entry = refs.get(e.id)
  if (!item || !entry || item.version !== e.version) throw new Error('The account list has changed. Reload it.')
  const { raw, paused, order, adjacent } = entry
  const current = items.indexOf(item)
  if (e.kind === 'pauseProvider') {
    if (!item.canPause || item.paused === e.paused) throw new Error('Check whether the account is paused.')
    const next = e.paused ? [...paused, raw] : paused.filter((id) => id !== raw)
    await callOrca(conn, 'settings.update', { pausedAccounts: { [item.provider]: next } }, prefs)
  } else {
    if (!item[e.direction]) throw new Error('The account order cannot be changed.')
    const a = order.indexOf(raw),
      b = adjacent[e.direction === 'up' ? 0 : 1]!
    order[a] = order[b]!
    order[b] = raw
    await callOrca(conn, 'settings.update', { providerAccountOrder: { [item.provider]: order } }, prefs)
  }
  const after = await providerPage(conn)
  if (
    e.kind === 'pauseProvider'
      ? after.items.find((i) => i.id === e.id)?.paused !== e.paused
      : after.items[current + (e.direction === 'up' ? -1 : 1)]?.id !== e.id
  )
    throw new Error('Check the account settings on the device again.')
  return after
}
