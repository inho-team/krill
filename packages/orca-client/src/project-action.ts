import { orca } from './orca-runtime.js'
import { operationModels, actionMenus, applyModel } from './project-action-models.js'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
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
    throw new Error('Git 프로젝트를 확인하세요.')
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
  return {
    async action(conn: OrcaConnection, query: ProjectActionQuery) {
      return read(await readRepos(conn), ProjectActionQuery.parse(query)).state
    },
    async changeAction(conn: OrcaConnection, input: ProjectActionEdit) {
      const edit = ProjectActionEdit.parse(input)
      const { fields, action, id } = edit
      const { ai, recipe, state, host } = read(await readRepos(conn), edit)
      if (edit.revision !== state.revision) throw new Error('기기의 Git 설정이 바뀌었습니다. 다시 불러오세요.')
      if (state.boundArgs && fields.agentArgs !== state.fields.agentArgs)
        throw new Error('구조화된 인수는 Orca에서 변경하세요.')
      if (
        (fields.agentId !== state.fields.agentId || edit.model) &&
        fields.agentId &&
        state.menus &&
        !state.menus.some((m) => m.agent === fields.agentId)
      )
        throw new Error('Git 문구 생성을 지원하는 에이전트를 선택하세요.')
      if (fields.agentId !== state.fields.agentId || edit.model) {
        if (state.boundAgent && fields.agentId !== state.fields.agentId)
          throw new Error('모델이나 권한이 연결된 에이전트는 Orca에서 변경하세요.')
        if (fields.agentId) {
          const { agents } = await orcaLaunchPreferences.get(conn)
          if (fields.agentId === 'custom' || !agents.some((a) => a.id === fields.agentId && a.enabled))
            throw new Error('기기에서 사용할 수 없는 에이전트입니다.')
        }
      }
      // 다른 작업, 권한, 모델은 기기에서 읽은 값만 보존한다.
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
      applyModel(edit, ai, host)
      const result = await callOrca(
        conn,
        'repo.update',
        { repo: 'id:' + id, updates: { sourceControlAi: Object.keys(ai).length ? ai : null } },
        z.object({ repo: z.unknown() }),
      )
      const saved = read([result.repo], edit).state
      const menu = saved.menus?.find((m) => m.agent === fields.agentId)
      if (
        !isDeepStrictEqual(saved.fields, fields) ||
        (edit.model &&
          (menu?.current !== edit.model.id ||
            (edit.model.effort !== undefined &&
              menu?.models.find((m) => m.id === edit.model?.id)?.effort !== edit.model.effort)))
      )
        throw new Error('기기에 저장된 작업 설정을 확인할 수 없습니다. 다시 불러오세요.')
      return saved
    },
  }
}
