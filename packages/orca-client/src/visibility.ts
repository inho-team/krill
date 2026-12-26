import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import * as z from 'zod'
import { VisibilityEdit, VisibilityFields, type VisibilityState } from '@pitter/protocol'
import { orca } from './orca-runtime.js'
import { callOrca, type OrcaConnection } from './rpc.js'
import { visibilityOptions } from './visibility-options.js'
const prefs = VisibilityFields.omit({ sources: true }).partial()
const globalSchema = z.object({
  settings: z.object({
    worktreeVisibilityDefaults: z.object({
      external: z.enum(['show', 'hide']),
      customSources: VisibilityFields.shape.sources.optional(),
      sourcePreferences: prefs.optional(),
    }),
  }),
})
const repoSchema = z.object({
  id: z.string(),
  hiddenAt: z.nullish(z.number()),
  connectionId: z.nullish(z.string()),
  executionHostId: z.nullish(z.string()),
  kind: z.literal('git').optional(),
  agentWorktreeVisibility: z.enum(['show', 'hide']).nullish(),
  customWorktreeVisibilitySources: VisibilityFields.shape.sources.optional(),
  worktreeVisibilitySourcePreferences: prefs.optional(),
})
function fields(sources?: VisibilityFields['sources'], p?: z.infer<typeof prefs>): VisibilityFields {
  return { sources: sources ?? [], builtIn: p?.builtIn ?? {}, custom: p?.custom ?? {} }
}
export function visibilityMethods(readRepos: (c: OrcaConnection) => Promise<unknown[]>) {
  async function read(c: OrcaConnection, id?: string) {
    const { external, customSources, sourcePreferences } = (
      await callOrca(c, 'settings.get', undefined, globalSchema, visibilityOptions)
    ).settings.worktreeVisibilityDefaults
    const device = fields(customSources, sourcePreferences)
    let current = device,
      agent: VisibilityState['agent']
    if (id) {
      const rows = (await readRepos(c)).filter((r) => z.object({ id: z.literal(id) }).safeParse(r).success)
      const [repo] = z.tuple([repoSchema]).parse(rows)
      if (repo.hiddenAt != null || repo.connectionId || (repo.executionHostId && repo.executionHostId !== 'local'))
        throw new Error('Choose a local Git project.')
      current = fields(repo.customWorktreeVisibilitySources, repo.worktreeVisibilitySourcePreferences)
      agent = repo.agentWorktreeVisibility ?? undefined
    }
    const defaults = id ? device : fields()
    const revision = createHash('sha256')
      .update(JSON.stringify([id, external, agent, defaults, current]))
      .digest('hex')
    return { external, state: { fields: current, defaults, agent, revision } }
  }
  async function visibility(c: OrcaConnection, id?: string): Promise<VisibilityState> {
    return (await read(c, id)).state
  }
  return {
    visibility,
    async changeVisibility(c: OrcaConnection, input: VisibilityEdit) {
      const { id, revision, fields: next } = VisibilityEdit.parse(input)
      const { external, state } = await read(c, id)
      if (revision !== state.revision) throw new Error('Reload the visibility rules.')
      const { sources, builtIn, custom } = next
      const combined = [...sources, ...state.defaults.sources]
      if (!isDeepStrictEqual(combined, orca.normalizeCustomWorktreeVisibilitySources(combined)))
        throw new Error('Check for duplicate folders or invalid paths.')
      const known = new Set(combined.map((s) => s.id))
      for (const key of Object.keys({ ...state.fields.custom, ...custom })) {
        if (
          !known.has(key) &&
          custom[key] !== state.fields.custom[key] &&
          !(state.fields.sources.some((s) => s.id === key) && !custom[key])
        )
          throw new Error('Only registered folders can be changed.')
      }
      if (id)
        await callOrca(
          c,
          'repo.update',
          {
            repo: 'id:' + id,
            updates: {
              customWorktreeVisibilitySources: sources,
              worktreeVisibilitySourcePreferences: { builtIn, custom },
            },
          },
          z.object({ repo: z.unknown() }),
          visibilityOptions,
        )
      else
        await callOrca(
          c,
          'settings.update',
          { worktreeVisibilityDefaults: { external, customSources: sources, sourcePreferences: { builtIn, custom } } },
          globalSchema,
          visibilityOptions,
        )
      const saved = await visibility(c, id)
      if (!isDeepStrictEqual(saved.fields, next)) throw new Error('Could not confirm that it was saved on the device.')
      return saved
    },
  }
}
