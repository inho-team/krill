import { UnexpectedOrcaResponse } from './expect-shape.js'
import { LaunchEdit, type LaunchModelMenu } from '@pitter/protocol'
import * as z from 'zod'
import { AGENT_CLIENT_CAPABILITIES } from './agent-session.js'
import { orca } from './orca-runtime.js'
import { callOrca, type OrcaConnection } from './rpc.js'

const choice = z.object({ value: z.string(), label: z.string() })
const listing = z.object({
  origin: z.enum(['live-session', 'probe']),
  models: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      isDefault: z.boolean().default(false),
      resolvedModel: z.string().nullable().optional(),
      effortsKnown: z.boolean().optional(),
      defaultEffort: z.string().optional(),
      efforts: z.array(choice).default([]),
      supportsFastMode: z.boolean().optional(),
      defaultFastMode: z.boolean().optional(),
      serviceTiers: z.array(choice).optional(),
      levelVariants: z.boolean().optional(),
    }),
  ),
  fastModeSupport: z.object({ supported: z.boolean() }).optional(),
})
export type Listing = z.infer<typeof listing>
export async function readListing(conn: OrcaConnection, agent: string, refresh = false) {
  if (
    !Object.hasOwn(orca.TUI_AGENT_DISPLAY_NAMES, agent) ||
    !orca.getAgentSessionOptionLaunchCatalog(agent)?.modelApply.launchArgs
  )
    return
  // Opening the settings screen does not start a new CLI. The list is refreshed on the device only when requested directly.
  const params = refresh ? { agent, waitForListing: true } : { agent, savedOnly: true }
  try {
    const result = await callOrca(
      conn,
      'agentSession.modelCatalog',
      params,
      z.union([z.object({ origin: z.literal('unknown') }), listing]),
      {
        timeoutMs: refresh ? 15000 : 3500,
        capabilities: [...AGENT_CLIENT_CAPABILITIES, 'agent-session.coherent-model-catalog.v1'],
      },
    )
    return result.origin === 'unknown' || !result.models.length ? undefined : result
  } catch (error) {
    if (error instanceof UnexpectedOrcaResponse) throw error
    return undefined
  }
}
export function modelMenu(
  agent: string,
  model: string | undefined,
  values: Record<string, string> = {},
  catalog?: Listing,
): LaunchModelMenu | undefined {
  const seed = orca.getAgentSessionOptionLaunchCatalog(agent)
  if (!seed?.modelApply.launchArgs) return
  const entry = { agent, catalog: catalog ?? { origin: 'unknown' }, terminal: {} }
  const inventory = catalog ? orca.agentPickerModels(entry) : seed.models
  const models = inventory
    .filter(({ id }) => LaunchEdit.safeParse({ kind: 'model', agent, model: id }).success)
    .map(({ id, label }) => ({ id, label }))
  const declared = orca.sourceControlActionOptions(agent, model ?? '')
  const known = seed.models.some((m) => m.id === model)
  const options: LaunchModelMenu['options'] = []
  const available = catalog ? orca.agentPickerEntryOptions(entry, model, 'terminal') : declared.map((r) => r.option)
  const addOption = (option: (typeof available)[number]) => {
    const key = option.id
    if (key !== 'effort' && key !== 'fastMode' && key !== 'thinking' && key !== 'serviceTier') return
    if (agent === 'codex' && key === 'fastMode') return
    if (!catalog && !known && option.category === 'mode') return
    if (!model && option.apply.composedIntoModel) return
    const choices =
      option.kind.type === 'boolean'
        ? [
            { value: 'true', label: 'On' },
            { value: 'false', label: 'Off' },
          ]
        : option.kind.choices.filter((c) => /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(c.value))
    if (!choices.length) return
    options.push({
      key,
      route: declared.find((r) => r.option.id === key)?.route ?? null,
      choices,
      current: values[key] ?? null,
    })
  }
  available.forEach(addOption)
  return { source: catalog ? 'device' : 'builtin', models, options }
}
export function optionPatch(
  agent: string,
  model: string | null,
  menu: LaunchModelMenu,
  key: string,
  value: string | null,
  catalog?: Listing,
) {
  const field = menu.options.find((o) => o.key === key)
  if (!field || (value !== null && !field.choices.some((c) => c.value === value)))
    throw new Error('This model does not support this option.')
  const options = Object.fromEntries(menu.options.flatMap((o) => (o.current === null ? [] : [[o.key, o.current]])))
  return orca.withComposedParts(
    catalog?.models.find((m) => m.id === model),
    { options },
    orca.sourceControlActionOptions(agent, model ?? '').map((r) => r.option),
    { options: { [key]: value } },
  )
}
