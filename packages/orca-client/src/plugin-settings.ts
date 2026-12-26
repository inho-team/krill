import { randomUUID } from 'node:crypto'
import * as z from 'zod'
import type { PluginPage, PluginEdit } from '@pitter/protocol'
import { callOrca, type OrcaConnection } from './rpc.js'
import { OrcaRpcError } from './errors.js'
import { orca } from './orca-runtime.js'

const s = z.string(),
  b = z.boolean(),
  nullable = s.nullable()
const capabilities = z.array(z.object({ kind: s, description: s }))
const installedSchema = z.array(
  z.object({
    pluginKey: s,
    name: s,
    version: s,
    publisher: s,
    status: s,
    needsReconsent: b,
    requiredByTeam: b.optional(),
    blockedByKillList: z.unknown().optional(),
    managedByTeams: z.array(s).optional(),
    description: s.optional(),
    execution: s.optional(),
    official: b.optional(),
    bundled: b.optional(),
    isDev: b.optional(),
    devChangeCount: z.number().int().nonnegative().optional(),
    hasWorker: b.optional(),
    consentFingerprint: nullable.optional(),
    capabilities: capabilities.optional(),
    source: z.object({ kind: s }).optional(),
  }),
)
const catalogs = z.array(
  z.object({
    id: s,
    name: nullable,
    url: s,
    ref: s,
    official: b,
    stale: b,
    owner: nullable.optional(),
    fetchedAt: z.number().nonnegative().max(8.64e15).nullish(),
  }),
)
const rights = (caps: z.infer<typeof capabilities>) => caps.map((c) => c.kind + ' · ' + c.description)
function item(p: z.infer<typeof installedSchema>[number]): PluginPage['items'][number] {
  const managed = !!(p.requiredByTeam || p.managedByTeams?.length || p.blockedByKillList)
  const locked = managed || p.needsReconsent || !['running', 'idle', 'disabled', 'errored'].includes(p.status)
  const canRemove = () =>
    !managed &&
    p.bundled === false &&
    p.isDev === false &&
    ['marketplace', 'git', 'local-path'].includes(p.source?.kind ?? '')
  const removable = canRemove()
  return {
    id: p.pluginKey,
    name: p.name,
    version: p.version,
    publisher: p.publisher,
    status: p.status,
    locked,
    description: p.description,
    execution: p.execution,
    source: p.source?.kind,
    official: p.official,
    rights: rights(p.capabilities ?? []),
    reviewable: !managed && p.needsReconsent && !!p.consentFingerprint,
    ...(p.isDev
      ? {
          development: true,
          unloadable: !managed && p.bundled !== true && !p.pluginKey.startsWith('invalid-development-plugin-'),
          changes: p.devChangeCount,
        }
      : {}),
    removable,
    updatable: removable && p.source?.kind !== 'local-path',
    restartable: !locked && !!p.hasWorker && p.status !== 'disabled',
  }
}
async function installed(conn: OrcaConnection) {
  return callOrca(conn, 'plugins.list', undefined, installedSchema)
}
export async function pluginPage(conn: OrcaConnection): Promise<PluginPage> {
  const items = (await installed(conn)).map(item)
  // If an older version cannot query the catalog, the system state is not guessed.
  try {
    const list = await callOrca(conn, 'plugins.catalogList', undefined, catalogs)
    return { page: 'plugins', items, catalogs: list, enabled: true }
  } catch (e) {
    return {
      page: 'plugins',
      items,
      catalogs: [],
      enabled: e instanceof OrcaRpcError && e.code === 'plugin_system_disabled' ? false : null,
    }
  }
}

const catalogReview = z.object({
  kind: z.literal('catalog'),
  catalog: z.object({ url: s, ref: s, owner: nullable, repository: nullable }),
  approvalFingerprint: s.regex(/^cat1-[a-f0-9]{32}$/),
  why: s,
  grants: z.array(s),
})
const pluginReview = z.object({
  pluginKey: s,
  name: s,
  version: s,
  action: z.enum(['install', 'update', 'enable', 'dev-load']),
  isDev: b,
  why: s,
  approvalFingerprint: s.regex(/^ap1-[a-f0-9]{32}$/),
  source: z
    .object({
      kind: s,
      official: b,
      publisher: nullable,
      repository: nullable,
      url: nullable,
      ref: nullable,
      commit: nullable,
      path: nullable,
      catalog: z.object({ id: s, name: s, url: s, official: b }).nullable(),
    })
    .optional(),
  grants: z.object({
    execution: s,
    executionDescription: s,
    capabilities,
    contributions: z.array(z.object({ kind: s, name: s, detail: s.optional() })),
    replacements: z.array(z.object({ command: s, action: s })).optional(),
  }),
  update: z
    .object({
      fromVersion: s,
      growth: z.object({ execution: nullable, capabilities: z.array(s), contributions: z.array(s) }).nullable(),
      repositoryMoved: z.object({ from: s, to: s }).nullable(),
    })
    .optional(),
})
type Request = Exclude<PluginEdit, { kind: 'pluginApprove' | 'pluginCancel' }>
type Approval = { token: string; until: number; edit: Request; fingerprint: string }
const pending = new WeakMap<OrcaConnection, Approval>()
function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('plugin state')
}
function describe(edit: Request, data: unknown) {
  if (edit.kind === 'pluginCatalogAdd') {
    const r = catalogReview.parse(data)
    if (edit.ref) check(edit.ref === r.catalog.ref)
    return {
      title: r.catalog.url + ' · ' + r.catalog.ref,
      why: r.why,
      details: [r.catalog.owner ?? '', r.catalog.repository ?? '', ...r.grants].filter(Boolean),
      fingerprint: r.approvalFingerprint,
    }
  }
  const r = pluginReview.parse(data)
  const verifyReview = () => {
    if (edit.kind === 'pluginDev') {
      check(edit.action === 'load' && r.action === 'dev-load' && r.isDev)
    } else if (edit.kind === 'pluginInstall') {
      check(r.action === 'install' && r.source?.kind === edit.source.kind)
      if (edit.source.kind === 'catalog') {
        check(r.pluginKey === edit.source.pluginKey)
        if (edit.source.catalog) check(r.source.catalog?.id === edit.source.catalog)
      }
    } else {
      check(
        ((edit.kind === 'plugin' && edit.enabled) ||
          (edit.kind === 'pluginAction' && ['review', 'update'].includes(edit.action))) &&
          edit.id === r.pluginKey,
      )
      if (edit.kind === 'pluginAction' && edit.action === 'update')
        check(r.action === 'update' && r.source && r.update?.fromVersion === edit.version)
      else check(r.action === 'enable' && r.version === edit.version)
    }
  }
  verifyReview()
  return reviewDetails(edit, r)
}
function reviewDetails(edit: Request, r: z.infer<typeof pluginReview>) {
  const { grants: g, source: o, update: u } = r
  const details = [
    r.action,
    edit.kind === 'pluginDev' ? edit.path : r.isDev ? 'DEV' : '',
    o &&
      [o.kind, o.official ? 'Official' : 'Third-party', o.publisher, o.repository, o.url, o.ref, o.commit, o.path]
        .filter(Boolean)
        .join(' · '),
    o?.catalog && [o.catalog.name, o.catalog.id, o.catalog.url].join(' · '),
    u && u.fromVersion + ' → ' + r.version,
    u?.repositoryMoved && u.repositoryMoved.from + ' → ' + u.repositoryMoved.to,
    u?.growth &&
      [u.growth.execution, ...u.growth.capabilities, ...u.growth.contributions]
        .filter(Boolean)
        .map((v) => '+ ' + v)
        .join(' · '),
    g.execution + ' · ' + g.executionDescription,
    ...rights(g.capabilities),
    ...g.contributions.map((c) => [c.kind, c.name, c.detail].filter(Boolean).join(' · ')),
    ...(g.replacements ?? []).map((c) => c.action + ' → ' + c.command),
  ]
  return {
    ...(edit.kind === 'pluginDev' ? { development: true } : {}),
    title: [r.name, r.pluginKey, r.version].join(' · '),
    why: r.why,
    details: details.filter((v): v is string => !!v),
    fingerprint: r.approvalFingerprint,
  }
}

export async function changePlugin(conn: OrcaConnection, input: PluginEdit): Promise<PluginPage> {
  if (input.kind === 'pluginCancel') {
    if (pending.get(conn)?.token === input.token) pending.delete(conn)
    return pluginPage(conn)
  }
  if (input.kind !== 'pluginApprove') {
    pending.delete(conn)
    return apply(conn, input)
  }
  const a = pending.get(conn)
  check(a && a.token === input.token && Date.now() < a.until)
  pending.delete(conn)
  return apply(conn, a.edit, a.fingerprint)
}

function pluginApproval(fingerprint?: string) {
  return fingerprint ? { approvalFingerprint: fingerprint } : {}
}
function catalogInput(e: Extract<Request, { kind: 'pluginCatalogAdd' }>) {
  check(orca.parsePluginGitInstallInput(e.input).ok)
  return { input: e.input, ...(e.ref ? { ref: e.ref } : {}) }
}
async function apply(conn: OrcaConnection, e: Request, fingerprint?: string): Promise<PluginPage> {
  const approval = pluginApproval(fingerprint)
  let method: string, params: unknown
  switch (e.kind) {
    case 'pluginDev':
      method = e.action === 'load' ? 'plugins.devLoad' : 'plugins.devUnload'
      params = { path: e.path, ...approval }
      break
    case 'pluginSystem':
      method = 'plugins.setSystemEnabled'
      params = { enabled: e.enabled }
      break
    case 'pluginRefresh':
      method = 'plugins.refresh'
      break
    case 'pluginCatalogAdd':
      method = 'plugins.catalogAdd'
      params = { ...catalogInput(e), ...approval }
      break
    case 'pluginCatalogRemove':
      check((await pluginPage(conn)).catalogs.some((c) => c.id === e.id && !c.official))
      method = 'plugins.catalogRemove'
      params = { catalog: e.id }
      break
    case 'pluginInstall':
      if (e.source.kind === 'git') check(orca.parsePluginGitInstallInput(e.source.input).ok)
      method = 'plugins.install'
      params = { source: e.source, ...approval }
      break
    default: {
      const p = (await installed(conn)).find((p) => p.pluginKey === e.id)
      check(p && p.version === e.version)
      const i = item(p)
      const pluginKey = e.id
      if (e.kind === 'plugin') {
        check(!i.locked && (i.status === 'disabled') === e.enabled)
        method = 'plugins.setEnabled'
        params = { pluginKey, enabled: e.enabled, ...approval }
        break
      }
      params = { pluginKey }
      switch (e.action) {
        case 'logs': {
          const log = await callOrca(
            conn,
            'plugins.getLogs',
            params,
            z.object({
              pluginKey: z.literal(pluginKey),
              lines: z.array(z.object({ ts: z.number(), level: s, line: s })),
            }),
          )
          const lines = log.lines
            .slice(-100)
            .map(
              (l) =>
                new Date(l.ts).toISOString() +
                ' ' +
                l.level +
                ' ' +
                l.line
                  .replace(/(bearer\s+|(?:token|password|secret|api[_-]?key)\s*[:=]\s*)\S+/gi, '$1•••')
                  .slice(0, 2000),
            )
          return { ...(await pluginPage(conn)), logs: { name: p.name, lines } }
        }
        case 'restart':
          check(i.restartable)
          method = 'plugins.restart'
          break
        case 'unload':
          check(i.unloadable)
          method = 'plugins.devUnload'
          break
        case 'remove':
          check(i.removable)
          method = 'plugins.uninstall'
          break
        case 'update':
          check(i.updatable)
          method = 'plugins.update'
          params = { pluginKey, ...approval }
          break
        case 'review':
        case 'decline':
          check(i.reviewable)
          method = 'plugins.consent'
          params = {
            pluginKey,
            decision: e.action === 'review' ? 'approve' : 'keep-disabled',
            reviewedFingerprint: p.consentFingerprint,
            ...approval,
          }
          break
      }
    }
  }
  return runPlugin(conn, e, method, params)
}
async function runPlugin(conn: OrcaConnection, e: Request, method: string, params: unknown): Promise<PluginPage> {
  let result: unknown
  try {
    result = await callOrca(conn, method, params, z.unknown(), { timeoutMs: 120000 })
  } catch (err) {
    if (
      !(err instanceof OrcaRpcError) ||
      err.method !== method ||
      !['approval_required', 'approval_stale'].includes(err.code)
    )
      throw err
    const { fingerprint, ...review } = describe(e, err.data)
    const page = await pluginPage(conn)
    const token = randomUUID()
    pending.set(conn, { token, until: Date.now() + 300000, edit: e, fingerprint })
    return { ...page, review: { ...review, token, stale: err.code === 'approval_stale' } }
  }
  const page = await pluginPage(conn)
  if (method === 'plugins.update')
    page.result = z.object({ status: z.enum(['updated', 'up-to-date', 'pinned']) }).parse(result).status
  return page
}
