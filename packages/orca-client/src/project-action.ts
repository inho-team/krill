import { discoverActionMenu } from './project-action-catalog.js'
import { orca } from './orca-runtime.js'
import { operationModels, actionMenus, applyModel } from './project-action-models.js'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  ActionCatalogQuery,
  ActionFields,
  ProjectActionQuery,
  ProjectActionEdit,
  isLaunchAction,
  type ProjectActionState,
} from '@pitter/protocol'
import * as z from 'zod'
import { orcaLaunchPreferences } from './launch-preferences.js'
import { callOrca, type OrcaConnection } from './rpc.js'

const record = z.record(z.string(), z.unknown())
const source = z.looseObject({
  modelOverridesByOperation: operationModels.optional(),
  actionOverrides: z.record(z.string(), record).optional(),
  instructionsByOperation: z.record(z.string(), z.string().nullable()).optional(),
})
const project = z.object({
  id: z.string(),
  kind: z.string().optional(),
  executionHostId: z.string().nullish(),
  connectionId: z.string().nullish(),
  hiddenAt: z.number().nullish(),
  sourceControlAi: source.nullish(),
})
function read(input: unknown[], { id, action }: ProjectActionQuery) {
  const matches = input.filter((r) => z.object({ id: z.literal(id) }).safeParse(r).success)
  const row = project.safeParse(matches[0])
  if (matches.length !== 1 || !row.success || row.data.kind === 'folder' || row.data.hiddenAt != null)
    throw new Error('Check the Git project.')
  const ai = row.data.sourceControlAi ?? {}
  const recipe = ai.actionOverrides?.[action] ?? {}
  const instruction = ai.instructionsByOperation?.[action]?.trim()
  const template =
    recipe.commandInputTemplate ??
    (instruction
      ? action === 'branchName'
        ? instruction + '\n\n{basePrompt}'
        : '{basePrompt}\n\n' + instruction
      : undefined)
  const fields = ActionFields.parse({
    ...(recipe.agentId !== undefined ? { agentId: recipe.agentId } : {}),
    ...(template !== undefined ? { commandInputTemplate: template } : {}),
    ...(recipe.agentArgs !== undefined ? { agentArgs: recipe.agentArgs } : {}),
    ...(isLaunchAction(action) && recipe.surface !== undefined ? { surface: recipe.surface } : {}),
  })
  const host = orca.getRepoCommitMessageModelDiscoveryHostKey(row.data)
  const state: ProjectActionState = {
    ...(!isLaunchAction(action) ? { menus: actionMenus(ai.modelOverridesByOperation, action, host) } : {}),
    revision: createHash('sha256')
      .update(JSON.stringify([id, action, host, ai]))
      .digest('hex'),
    fields,
    boundAgent: !!(recipe.launchPreferences || recipe.argumentChoices),
    boundArgs: !!recipe.argumentChoices,
  }
  return { ai, recipe, state, host }
}
export function projectActionMethods(readRepos: (conn: OrcaConnection) => Promise<unknown[]>) {
  async function actionCatalog(conn: OrcaConnection, input: ActionCatalogQuery) {
    const q = ActionCatalogQuery.parse(input)
    const { state, ai, host } = read(await readRepos(conn), q)
    if (q.revision !== state.revision) throw new Error('The Git settings on the device have changed. Reload them.')
    const base = state.menus?.find((m) => m.agent === q.agent)
    if (!base || host.startsWith('ssh:')) throw new Error('The model list cannot be queried for this project.')
    return discoverActionMenu(conn, q, base, ai.modelOverridesByOperation?.[q.action]?.selectedThinkingByModel)
  }
  return {
    actionCatalog,
    async action(conn: OrcaConnection, query: ProjectActionQuery) {
      return read(await readRepos(conn), ProjectActionQuery.parse(query)).state
    },
    async changeAction(conn: OrcaConnection, input: ProjectActionEdit) {
      const edit = ProjectActionEdit.parse(input)
      const { fields, action, id } = edit
      const catalog = edit.verifyCatalog
        ? await actionCatalog(conn, { id, action, revision: edit.revision, agent: fields.agentId! })
        : undefined
      if (catalog && catalog.origin !== 'probe') throw new Error('Check the account model list again.')
      const { ai, recipe, state, host } = read(await readRepos(conn), edit)
      const validateAgent = async () => {
        if (edit.revision !== state.revision)
          throw new Error('The Git settings on the device have changed. Reload them.')
        if (state.boundArgs && fields.agentArgs !== state.fields.agentArgs)
          throw new Error('Change structured arguments in Orca.')
        if (
          (fields.agentId !== state.fields.agentId || edit.model) &&
          fields.agentId &&
          state.menus &&
          !state.menus.some((m) => m.agent === fields.agentId)
        )
          throw new Error('Choose an agent that supports generating Git text.')
        if (fields.agentId !== state.fields.agentId || edit.model) {
          if (state.boundAgent && fields.agentId !== state.fields.agentId)
            throw new Error('Change agents with a linked model or permission in Orca.')
          if (fields.agentId && !catalog) {
            const { agents } = await orcaLaunchPreferences.get(conn)
            if (fields.agentId === 'custom' || !agents.some((a) => a.id === fields.agentId && a.enabled))
              throw new Error('This agent cannot be used on the device.')
          }
        }
      }
      await validateAgent()
      const updateRecipe = () => {
        // Other actions, permissions and models are only preserved as read from the device.
        for (const key of ['agentId', 'commandInputTemplate', 'agentArgs', 'surface'] as const) {
          if (fields[key] === state.fields[key]) continue
          if (fields[key] === undefined) delete recipe[key]
          else recipe[key] = fields[key]
          if (key === 'commandInputTemplate' && ai.instructionsByOperation) {
            delete ai.instructionsByOperation[action]
            if (!Object.keys(ai.instructionsByOperation).length) delete ai.instructionsByOperation
          }
        }
        const overrides = ai.actionOverrides ?? {}
        if (Object.keys(recipe).length) overrides[action] = recipe
        else delete overrides[action]
        if (Object.keys(overrides).length) ai.actionOverrides = overrides
        else delete ai.actionOverrides
      }
      updateRecipe()
      applyModel(edit, ai, host, catalog)
      const result = await callOrca(
        conn,
        'repo.update',
        { repo: 'id:' + id, updates: { sourceControlAi: Object.keys(ai).length ? ai : null } },
        z.object({ repo: z.unknown() }),
      )
      const verifySaved = () => {
        const { state: saved, ai: savedAI } = read([result.repo], edit)
        const base = saved.menus?.find((m) => m.agent === fields.agentId)
        if (catalog && base) {
          const thinking = savedAI.modelOverridesByOperation?.[action]?.selectedThinkingByModel
          saved.catalog = {
            ...catalog,
            current: base.current,
            models: catalog.models.map((v) => ({
              ...v,
              effort: v.levels.find((l) => l.id === thinking?.[v.id])?.id ?? null,
            })),
          }
        }
        const menu = saved.catalog ?? base
        if (
          !isDeepStrictEqual(saved.fields, fields) ||
          (edit.model &&
            (menu?.current !== edit.model.id ||
              (edit.model.effort !== undefined &&
                menu?.models.find((m) => m.id === edit.model?.id)?.effort !== edit.model.effort)))
        )
          throw new Error('Cannot confirm the action settings saved on the device. Reload them.')
        return saved
      }
      return verifySaved()
    },
  }
}
