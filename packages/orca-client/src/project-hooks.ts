import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { SetupQuery, type SetupPreview, EditHooks, HookFields, type HookState } from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

const local = z.object({
  id: z.string(),
  hiddenAt: z.null().optional(),
  connectionId: z.null().optional(),
  executionHostId: z.literal('local').nullish(),
  hookSettings: z
    .looseObject({
      mode: z.enum(['auto', 'override']).optional(),
      setupRunPolicy: HookFields.shape.setupRunPolicy.optional(),
      commandSourcePolicy: HookFields.shape.commandSourcePolicy.exclude(['auto']).optional(),
      scripts: z
        .looseObject({ setup: HookFields.shape.setup.optional(), archive: HookFields.shape.archive.optional() })
        .optional(),
    })
    .nullish(),
})
function current(rows: unknown[], id: string) {
  const matches = rows.filter((r) => z.object({ id: z.literal(id) }).safeParse(r).success)
  const result = local.safeParse(matches[0])
  if (matches.length !== 1 || !result.success)
    throw new Error('Check the local project and hook settings on the device.')
  const hooks = result.data.hookSettings ?? {}
  const fields: HookFields = {
    setupRunPolicy: hooks.setupRunPolicy ?? 'run-by-default',
    commandSourcePolicy: hooks.commandSourcePolicy ?? 'auto',
    setup: hooks.scripts?.setup ?? '',
    archive: hooks.scripts?.archive ?? '',
  }
  const revision = createHash('sha256')
    .update(JSON.stringify([id, hooks]))
    .digest('hex')
  return { hooks, state: { fields, revision } }
}
export function projectHookMethods(readRepos: (conn: OrcaConnection) => Promise<unknown[]>) {
  return {
    async setupPreview(conn: OrcaConnection, input: SetupQuery): Promise<SetupPreview> {
      const { id, baseBranch } = SetupQuery.parse(input)
      const { state } = current(await readRepos(conn), id)
      const result = await callOrca(
        conn,
        'repo.hooks',
        { repo: 'id:' + id, createSource: { kind: 'base', baseBranch } },
        z.object({
          setupConfig: z
            .object({ source: z.enum(['local', 'yaml', 'both']), command: z.string().min(1).max(262144) })
            .nullable(),
          setupTrust: z
            .object({ contentHash: z.string().regex(/^[a-f0-9]{64}$/), scriptContent: z.string() })
            .optional(),
        }),
      )
      const config = result.setupConfig
      const command = config?.command ?? ''
      const trust = result.setupTrust
      if (
        config &&
        config.source !== 'local' &&
        (!trust ||
          !trust.scriptContent.trim() ||
          command !==
            (config.source === 'both'
              ? trust.scriptContent + '\n\n' + state.fields.setup.trim()
              : trust.scriptContent) ||
          createHash('sha256').update(trust.scriptContent.trim()).digest('hex') !== trust.contentHash)
      )
        throw new Error('Cannot read the shared commands.')
      if (config?.source === 'local' && command !== state.fields.setup.trim())
        throw new Error('Check the local setup command on the device again.')
      const approvedSetupHash = config && config.source !== 'local' ? trust!.contentHash : 'local-only'
      return {
        command,
        approvedSetupHash,
        revision: createHash('sha256')
          .update(JSON.stringify([id, baseBranch, state.revision, command, approvedSetupHash]))
          .digest('hex'),
      }
    },
    async hooks(conn: OrcaConnection, id: string): Promise<HookState> {
      const { state } = current(await readRepos(conn), id)
      const info = await callOrca(
        conn,
        'repo.hooks',
        { repo: 'id:' + id },
        z.object({ hasHooksFile: z.boolean() }),
      ).catch(() => undefined)
      return { ...state, ...(info ? { sharedFile: info.hasHooksFile } : {}) }
    },
    async changeHooks(conn: OrcaConnection, input: EditHooks): Promise<HookState> {
      const { id, revision, fields } = EditHooks.parse(input)
      const { hooks, state } = current(await readRepos(conn), id)
      if (revision !== state.revision) throw new Error('The hook settings have changed on the device. Reload them.')
      // repo.update replaces the whole object. The existing mode and properties this version does not know are preserved too.
      const next = {
        ...hooks,
        mode: hooks.mode ?? 'auto',
        setupRunPolicy: fields.setupRunPolicy,
        scripts: { ...hooks.scripts, setup: fields.setup, archive: fields.archive },
      }
      if (fields.commandSourcePolicy === 'auto') delete next.commandSourcePolicy
      else next.commandSourcePolicy = fields.commandSourcePolicy
      const result = await callOrca(
        conn,
        'repo.update',
        { repo: 'id:' + id, updates: { hookSettings: next } },
        z.object({ repo: z.unknown() }),
      )
      const saved = current([result.repo], id)
      if (!isDeepStrictEqual(saved.state.fields, fields) || !isDeepStrictEqual(saved.hooks, next))
        throw new Error('Could not confirm that the hooks were saved. Reload them.')
      return saved.state
    },
  }
}
