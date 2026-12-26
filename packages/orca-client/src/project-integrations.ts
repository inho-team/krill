import { isDeepStrictEqual } from 'node:util'
import {
  BindingEdit,
  IntegrationQuery,
  JiraReference,
  ProjectAccount,
  ProjectRemote,
  ProjectSyncResult,
  SyncProjectFork,
  type ProjectIntegrations,
} from '@pitter/protocol'
import * as z from 'zod'
import { listWorktrees } from './listing.js'
import { callOrca, type OrcaConnection } from './rpc.js'

const target = z.object({
  id: z.string(),
  kind: z.literal('git').optional(),
  hiddenAt: z.null().optional(),
  executionHostId: z.literal('local').nullish(),
  connectionId: z.null().optional(),
  ghAccount: ProjectAccount.strip().nullish(),
  defaultJiraProject: JiraReference.strip().nullish(),
  upstream: ProjectRemote.strip().nullish(),
})
function read(rows: unknown[], id: string) {
  const matches = rows.filter((r) => z.object({ id: z.literal(id) }).safeParse(r).success)
  const result = target.safeParse(matches[0])
  if (matches.length !== 1 || !result.success) throw new Error('Check the local Git project.')
  const row = result.data
  return {
    ghAccount: row.ghAccount ?? null,
    defaultJiraProject: row.defaultJiraProject ?? null,
    upstream: row.upstream ?? null,
  }
}
const inventory = z.object({
  capability: z.enum(['supported', 'unknown', 'unsupported']),
  accounts: z.array(ProjectAccount.extend({ active: z.boolean(), source: z.enum(['env', 'keyring']) }).strip()),
})
async function accounts(conn: OrcaConnection, id: string, refresh = false) {
  const a = await callOrca(
    conn,
    'github.listBindableAccounts',
    { repo: 'id:' + id, refreshCapability: refresh },
    inventory,
  )
  return { capability: a.capability, items: a.accounts }
}
const jiraRows = z.array(JiraReference.extend({ siteName: z.string().optional() }).strip())
async function jira(conn: OrcaConnection) {
  const status = await callOrca(
    conn,
    'jira.readStatus',
    undefined,
    z.object({ connected: z.boolean(), credentialError: z.string().nullish() }),
  )
  if (status.credentialError) throw new Error('Check the Jira connection.')
  const items = status.connected ? await callOrca(conn, 'jira.listProjects', { siteId: 'all' }, jiraRows) : []
  return { connected: status.connected, items }
}
export function projectIntegrationMethods(readRepos: (conn: OrcaConnection) => Promise<unknown[]>) {
  async function integrations(conn: OrcaConnection, input: IntegrationQuery): Promise<ProjectIntegrations> {
    const { id, refresh } = IntegrationQuery.parse(input)
    const row = read(await readRepos(conn), id)
    const [gh, j, issueSource] = await Promise.all([
      accounts(conn, id, refresh).catch(() => undefined),
      jira(conn).catch(() => undefined),
      callOrca(conn, 'github.repoIssueSource', { repo: 'id:' + id }, ProjectRemote.strip().nullable()).catch(
        () => undefined,
      ),
    ])
    return {
      ...row,
      ...(gh ? { accounts: gh } : {}),
      ...(j ? { jira: j } : {}),
      ...(issueSource !== undefined ? { issueSource } : {}),
    }
  }
  return {
    integrations,
    async changeBinding(conn: OrcaConnection, input: BindingEdit) {
      const edit = BindingEdit.parse(input)
      const { id, key, previous, value } = edit
      const repo = 'id:' + id
      const verify = async () => {
        if (!isDeepStrictEqual(read(await readRepos(conn), id)[key], previous))
          throw new Error('The connection settings were changed elsewhere.')
      }
      await verify()
      if (edit.key === 'ghAccount' && edit.value) {
        const picked = edit.value
        const gh = await accounts(conn, id)
        const matches = gh.items.filter(
          (a) => a.host === picked.host && a.user.toLowerCase() === picked.user.toLowerCase(),
        )
        if (
          gh.capability !== 'supported' ||
          matches.length !== 1 ||
          matches[0]?.source !== 'keyring' ||
          matches[0].user !== picked.user
        )
          throw new Error('Choose a registered GitHub account.')
        const checked = await callOrca(
          conn,
          'github.validateAccountBinding',
          { repo, ...picked },
          z.object({ ok: z.literal(true), binding: ProjectAccount.strip() }),
        )
        if (!checked.ok || !isDeepStrictEqual(checked.binding, picked))
          throw new Error('Cannot verify the GitHub account.')
      } else if (edit.key === 'defaultJiraProject' && edit.value) {
        const picked = edit.value
        const items = await callOrca(conn, 'jira.listProjects', { siteId: picked.siteId, strict: true }, jiraRows)
        const matches = items.filter((p) => p.siteId === picked.siteId && p.id === picked.id)
        if (matches.length !== 1 || !isDeepStrictEqual(JiraReference.strip().parse(matches[0]), picked))
          throw new Error('Choose the Jira project again.')
      }
      if (value) await verify()
      const saved = await callOrca(
        conn,
        'repo.update',
        { repo, updates: { [key]: value } },
        z.object({ repo: z.unknown() }),
      )
      const result = read([saved.repo], id)
      if (!isDeepStrictEqual(result[key], value)) throw new Error('The saved result on the device is different.')
      return result
    },
    async syncFork(conn: OrcaConnection, input: SyncProjectFork) {
      const { id, upstream } = SyncProjectFork.parse(input)
      const row = read(await readRepos(conn), id)
      if (!isDeepStrictEqual(row.upstream, upstream)) throw new Error('The upstream repository has changed.')
      const listing = await listWorktrees(conn, id)
      const main = listing.worktrees.filter((w) => w.repoId === id && w.isMain)
      if (listing.truncated || main.length !== 1) throw new Error('Cannot find the main worktree.')
      return callOrca(
        conn,
        'git.forkSync',
        { worktree: 'id:' + main[0]!.id, expectedUpstream: upstream },
        ProjectSyncResult,
        { timeoutMs: 120000 },
      )
    },
  }
}
