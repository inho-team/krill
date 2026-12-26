import { ActionModel, type ProjectActionEdit, type ActionMenu } from '@pitter/protocol'
import * as z from 'zod'
import { orca } from './orca-runtime.js'

const map = z.record(z.string(), z.string())
const choices = z.looseObject({
  selectedModelByAgent: map.optional(),
  selectedModelByAgentByHost: z.record(z.string(), map).optional(),
  selectedThinkingByModel: map.optional(),
})
export const operationModels = z.record(z.string(), choices)
type Models = z.infer<typeof operationModels>
export function actionMenus(all: Models | undefined, action: string, host: string): ActionMenu[] {
  const choice = all?.[action]
  return orca
    .listCommitMessageAgentIds()
    .filter((id) => !orca.isNamingOnlyTextAgent(id))
    .map((agent) => {
      const cap = orca.getCommitMessageAgentCapability(agent)!
      const raw =
        choice?.selectedModelByAgentByHost?.[host]?.[agent] ??
        (host === 'local' ? choice?.selectedModelByAgent?.[agent] : undefined)
      const current = raw && ActionModel.safeParse({ id: raw }).success ? raw : null
      const models = [...cap.models]
      if (current && !models.some((m) => m.id === current)) {
        const model = orca.getCommitMessageModel(agent, current)
        if (model) models.push(model)
      }
      return {
        agent,
        dynamic: cap.modelSource === 'dynamic',
        current: models.some((m) => m.id === current) ? current : null,
        models: models.map((m) => ({
          id: m.id,
          label: m.label,
          levels: m.thinkingLevels ?? [],
          effort: m.thinkingLevels?.find((l) => l.id === choice?.selectedThinkingByModel?.[m.id])?.id ?? null,
        })),
      }
    })
}
export function applyModel(
  edit: ProjectActionEdit,
  ai: { modelOverridesByOperation?: Models },
  host: string,
  listing?: ActionMenu,
) {
  const {
    model,
    fields: { agentId, agentArgs },
    action,
  } = edit
  if (!model || !agentId) return
  const validateModel = () => {
    const choice = model.id
      ? listing
        ? listing.models.find((m) => m.id === model.id)
        : orca.getCommitMessageModel(agentId, model.id)
      : undefined
    if (model.id && !choice) throw new Error('Choose a model this agent supports.')
    if (
      model.effort &&
      !(choice && ('levels' in choice ? choice.levels : choice.thinkingLevels)?.some((t) => t.id === model.effort))
    )
      throw new Error('Choose a reasoning effort the model supports.')
  }
  validateModel()
  function write(
    change:
      { field: 'model'; value: string | undefined } | { field: 'effort'; modelId: string; value: string | undefined },
  ) {
    const result = orca.saveSourceControlAiActionModelChoice({
      target: { type: 'repo', repoId: edit.id },
      settings: {},
      repo: { sourceControlAi: ai },
      agentId: agentId!,
      actionId: action,
      hostKeys: [host],
      change,
    })
    const next = result.update.sourceControlAi
    if (
      result.unrecognizedArguments ||
      (agentArgs?.trim() ?? '') !== (next?.actionOverrides?.[action]?.agentArgs?.trim() ?? '')
    )
      throw new Error('Check the model or reasoning effort option in the launch arguments first.')
    // Applies only Orca's model selection rules. Other actions and fields from newer versions stay in the original response.
    const all = ai.modelOverridesByOperation ?? {}
    const updated = next?.modelOverridesByOperation?.[action]
    const {
      selectedModelByAgent: _,
      selectedModelByAgentByHost: _h,
      selectedThinkingByModel: _t,
      ...rest
    } = all[action] ?? {}
    if (updated || Object.keys(rest).length) all[action] = { ...rest, ...updated }
    else delete all[action]
    if (Object.keys(all).length) ai.modelOverridesByOperation = all
    else delete ai.modelOverridesByOperation
  }
  const previous = ai.modelOverridesByOperation?.[action]
  const active =
    previous?.selectedModelByAgentByHost?.[host]?.[agentId] ??
    (host === 'local' ? previous?.selectedModelByAgent?.[agentId] : undefined)
  if ((active ?? null) !== model.id) write({ field: 'model', value: model.id ?? undefined })
  if (model.id && model.effort !== undefined)
    write({ field: 'effort', modelId: model.id, value: model.effort ?? undefined })
}
