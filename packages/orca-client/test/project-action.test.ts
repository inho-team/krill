import { test, expect, vi, beforeEach } from 'vitest'
import { orcaProjectPreferences as api } from '../src/project-preferences.js'
import { callOrca, type OrcaConnection } from '../src/rpc.js'
vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))
const conn = {} as OrcaConnection
const rpc = vi.mocked(callOrca)
const query = { id: 'one', action: 'commitMessage' } as const
const project = { id: 'one', displayName: 'One', badgeColor: '#000000' }
const ai = {
  enabled: true,
  customAgentCommand: 'private command',
  prCreationDefaults: { draft: true },
  actionOverrides: {
    commitMessage: { commandInputTemplate: '{basePrompt}', agentArgs: '--verbose' },
    fixChecks: { agentArgs: 'private args' },
  },
  modelOverridesByOperation: { commitMessage: { selectedModelByAgent: { codex: 'private model' } } },
}
function list(sourceControlAi: unknown) {
  rpc.mockResolvedValueOnce({ repos: [{ ...project, sourceControlAi }] })
}
beforeEach(() => {
  rpc.mockReset()
})
test('returns only the needed action, and changing one action preserves other models, commands and PR settings', async () => {
  list(ai)
  expect(JSON.stringify(await api.list(conn))).not.toContain('--verbose')
  list(ai)
  const state = await api.action(conn, query)
  expect(JSON.stringify(state)).not.toContain('private')
  expect(state.fields).toEqual(ai.actionOverrides.commitMessage)
  const fields = { commandInputTemplate: '{branch}', agentArgs: null, agentId: 'codex' }
  const next = { ...ai, actionOverrides: { ...ai.actionOverrides, commitMessage: fields } }
  list(ai)
  rpc
    .mockResolvedValueOnce({ settings: { disabledTuiAgents: [], defaultTuiAgent: null } })
    .mockResolvedValueOnce({ repo: { ...project, sourceControlAi: next } })
  expect(
    (await api.changeAction(conn, { ...query, revision: state.revision, confirmed: true, fields })).fields,
  ).toEqual(fields)
  expect(rpc.mock.calls.at(-1)?.slice(1, 3)).toEqual([
    'repo.update',
    { repo: 'id:one', updates: { sourceControlAi: next } },
  ])
})
test('restoring earlier instructions also clears the template of the same action', async () => {
  const q = { ...query, action: 'branchName' } as const
  const legacy = {
    instructionsByOperation: { branchName: 'short' },
    actionOverrides: { branchName: { commandInputTemplate: 'short\n\n{basePrompt}' } },
  }
  list(legacy)
  const state = await api.action(conn, q)
  expect(state.fields.commandInputTemplate).toEqual('short\n\n{basePrompt}')
  list(legacy)
  rpc.mockResolvedValueOnce({ repo: project })
  await api.changeAction(conn, { ...q, revision: state.revision, confirmed: true, fields: {} })
  expect(rpc.mock.calls.at(-1)?.[2]).toEqual({ repo: 'id:one', updates: { sourceControlAi: null } })
})
test('does not overwrite settings changed on the device or structured launch arguments', async () => {
  const q = { ...query, action: 'fixChecks' } as const
  const bound = {
    actionOverrides: {
      fixChecks: { agentId: 'codex', agentArgs: '--mode', argumentChoices: { syntaxAgent: 'codex' } },
    },
  }
  list(bound)
  const state = await api.action(conn, q)
  expect(state).toMatchObject({ boundAgent: true, boundArgs: true })
  const edit = { ...q, revision: state.revision, confirmed: true } as const
  list(ai)
  await expect(api.changeAction(conn, { ...edit, fields: {} })).rejects.toThrow('have changed')
  list(bound)
  await expect(api.changeAction(conn, { ...edit, fields: {} })).rejects.toThrow('structured')
  list(bound)
  await expect(api.changeAction(conn, { ...edit, fields: { ...state.fields, agentId: 'claude' } })).rejects.toThrow(
    'permission',
  )
  expect(rpc.mock.calls.every((c) => c[1] === 'repo.list')).toBe(true)
})
test('rejects duplicate or hidden projects and plain folders', async () => {
  for (const repos of [[project, project], [{ ...project, hiddenAt: 1 }], [{ ...project, kind: 'folder' }]]) {
    rpc.mockResolvedValueOnce({ repos })
    await expect(api.action(conn, query)).rejects.toThrow('Git project')
  }
})

test("saves the model and reasoning effort supported for text generation by Orca's rules, and preserves other agent choices", async () => {
  const fields = { agentId: 'codex' }
  const source = {
    actionOverrides: { commitMessage: fields },
    modelOverridesByOperation: {
      commitMessage: {
        selectedModelByAgent: { claude: 'sonnet' },
        selectedModelByAgentByHost: { 'ssh:dev': { codex: 'old' } },
      },
    },
  }
  list(source)
  const state = await api.action(conn, query)
  expect(state.menus?.map((m) => m.agent)).not.toContain('amp')
  const model = state.menus?.find((m) => m.agent === 'codex')?.models.find((m) => m.levels.length)
  if (!model) throw new Error('Check the Codex model and reasoning effort.')
  const effort = model.levels[0]!.id
  const next = {
    ...source,
    modelOverridesByOperation: {
      commitMessage: {
        selectedModelByAgent: { claude: 'sonnet', codex: model.id },
        selectedModelByAgentByHost: { 'ssh:dev': { codex: model.id } },
        selectedThinkingByModel: { [model.id]: effort },
      },
    },
  }
  const edit = { ...query, revision: state.revision, confirmed: true, fields, model: { id: model.id, effort } } as const
  list(source)
  rpc
    .mockResolvedValueOnce({ settings: { disabledTuiAgents: [], defaultTuiAgent: null } })
    .mockResolvedValueOnce({ repo: { ...project, sourceControlAi: next } })
  await api.changeAction(conn, edit)
  expect(rpc.mock.calls.at(-1)?.[2]).toEqual({ repo: 'id:one', updates: { sourceControlAi: next } })
  list(source)
  rpc.mockResolvedValueOnce({ settings: { disabledTuiAgents: [], defaultTuiAgent: null } })
  await expect(api.changeAction(conn, { ...edit, model: { id: model.id, effort: 'unsupported' } })).rejects.toThrow(
    'reasoning effort',
  )
  list(source)
  rpc.mockResolvedValueOnce({ settings: { disabledTuiAgents: [], defaultTuiAgent: null } })
  await expect(api.changeAction(conn, { ...edit, fields: { ...fields, agentArgs: '--model old' } })).rejects.toThrow(
    'launch arguments',
  )
  expect(rpc.mock.calls.filter((c) => c[1] === 'repo.update')).toHaveLength(1)
})

test('changing only the reasoning effort keeps the models of other run devices', async () => {
  const fields = { agentId: 'codex' }
  const selectedModelByAgent = { codex: 'gpt-5.5' }
  const selectedModelByAgentByHost = { 'ssh:dev': { codex: 'gpt-5.4' } }
  const choice = { selectedModelByAgent, selectedModelByAgentByHost }
  const source = { actionOverrides: { commitMessage: fields }, modelOverridesByOperation: { commitMessage: choice } }
  const next = {
    ...source,
    modelOverridesByOperation: { commitMessage: { ...choice, selectedThinkingByModel: { 'gpt-5.5': 'high' } } },
  }
  list(source)
  const { revision } = await api.action(conn, query)
  list(source)
  rpc
    .mockResolvedValueOnce({ settings: { disabledTuiAgents: [], defaultTuiAgent: null } })
    .mockResolvedValueOnce({ repo: { ...project, sourceControlAi: next } })
  await api.changeAction(conn, {
    ...query,
    revision,
    fields,
    model: { id: 'gpt-5.5', effort: 'high' },
    confirmed: true,
  })
  expect(rpc.mock.calls.at(-1)?.[2]).toEqual({ repo: 'id:one', updates: { sourceControlAi: next } })
})

const item = { id: 'device-v2', label: 'Device v2', thinkingLevels: [{ id: 'medium', label: 'Medium' }] }
const listing = {
  success: true,
  catalogOrigin: 'probe',
  capability: { id: 'codex' },
  models: [item, item, { id: '--bad', label: 'Bad' }],
  defaultModelId: item.id,
}
const tree = { id: 'main', repoId: 'one', isMainWorktree: true, path: '/one', branch: 'main' }
function discover(response: unknown = listing) {
  list({})
  rpc
    .mockResolvedValueOnce({ settings: { disabledTuiAgents: [], defaultTuiAgent: null } })
    .mockResolvedValueOnce({
      worktrees: [{ ...tree, id: 'other', repoId: 'other' }, { ...tree, id: 'branch', isMainWorktree: false }, tree],
    })
    .mockResolvedValueOnce(response)
}
test('does not query when a Git action is opened, and checks models only in the main workspace of the project the user asked for', async () => {
  list({})
  const { revision } = await api.action(conn, query)
  expect(rpc.mock.calls.map((c) => c[1])).toEqual(['repo.list'])
  const q = { ...query, agent: 'codex', revision }
  discover()
  const found = await api.actionCatalog(conn, q)
  expect(found.origin).toBe('probe')
  expect(found.models).toEqual([
    { id: item.id, label: item.label, preferred: true, levels: item.thinkingLevels, effort: null },
  ])
  expect(rpc.mock.calls.at(-1)?.slice(1, 3)).toEqual([
    'git.discoverCommitMessageModels',
    { worktree: 'id:main', agentId: 'codex' },
  ])
  discover({ ...listing, catalogOrigin: 'spec' })
  const fallback = await api.actionCatalog(conn, q)
  expect(fallback.origin).toBe('spec')
  expect(fallback.models.some((m) => m.id === item.id)).toBe(false)
  discover({ ...listing, capability: { id: 'claude' } })
  await expect(api.actionCatalog(conn, q)).rejects.toThrow('model list')
})
test("checks the model and reasoning effort against the device's latest list and rereads the result", async () => {
  list({})
  const { revision } = await api.action(conn, query)
  const edit = {
    ...query,
    revision,
    confirmed: true,
    verifyCatalog: true,
    fields: { agentId: 'codex' },
    model: { id: item.id, effort: 'medium' },
  } as const
  const next = {
    actionOverrides: { commitMessage: edit.fields },
    modelOverridesByOperation: {
      commitMessage: { selectedModelByAgent: { codex: item.id }, selectedThinkingByModel: { [item.id]: 'medium' } },
    },
  }
  discover()
  list({})
  rpc.mockResolvedValueOnce({ repo: { ...project, sourceControlAi: next } })
  const saved = await api.changeAction(conn, edit)
  expect(saved.catalog?.models[0]?.effort).toBe('medium')
  expect(saved.catalog?.current).toBe(item.id)
  expect(rpc.mock.calls.at(-1)?.[2]).toEqual({ repo: 'id:one', updates: { sourceControlAi: next } })
  discover({ ...listing, models: [{ ...item, id: 'other' }] })
  list({})
  await expect(api.changeAction(conn, edit)).rejects.toThrow('Choose a model')
  discover({ ...listing, models: [{ ...item, thinkingLevels: [] }] })
  list({})
  await expect(api.changeAction(conn, edit)).rejects.toThrow('reasoning effort')
  discover()
  list({ enabled: false })
  await expect(api.changeAction(conn, edit)).rejects.toThrow('have changed')
  discover({ ...listing, catalogOrigin: 'spec' })
  await expect(api.changeAction(conn, edit)).rejects.toThrow('account model')
  expect(rpc.mock.calls.filter((c) => c[1] === 'repo.update')).toHaveLength(1)
})
test('does not request a model query with an unsupported agent, duplicate workspaces or a disabled agent', async () => {
  list({})
  const { revision } = await api.action(conn, query)
  const q = { ...query, revision, agent: 'codex' }
  list({})
  await expect(api.actionCatalog(conn, { ...q, agent: 'unknown' })).rejects.toThrow()
  list({})
  rpc.mockResolvedValueOnce({ settings: { disabledTuiAgents: ['codex'], defaultTuiAgent: null } })
  await expect(api.actionCatalog(conn, q)).rejects.toThrow('agent')
  list({})
  rpc
    .mockResolvedValueOnce({ settings: { disabledTuiAgents: [], defaultTuiAgent: null } })
    .mockResolvedValueOnce({ worktrees: [tree, tree] })
  await expect(api.actionCatalog(conn, q)).rejects.toThrow('workspace')
  expect(rpc.mock.calls.some((c) => c[1] === 'git.discoverCommitMessageModels')).toBe(false)
})

test('for the device default, reads only the chosen action and leaves out launch arguments and environment of other actions', async () => {
  const sourceControlAi = {
    enabled: false,
    customAgentCommand: 'private',
    actions: {
      fixChecks: {
        agentId: 'codex',
        agentArgs: '--verbose',
        surface: 'chat',
        launchPreferences: {
          agentId: 'codex',
          permissionMode: 'ask',
          modelSelection: { model: { agentId: 'codex', value: 'demo' } },
          env: 'private',
        },
      },
      fixPushFailure: { agentArgs: 'private' },
    },
  }
  rpc.mockResolvedValue({ settings: { sourceControlAi } })
  expect(await api.gitDefaults(conn, {})).toEqual({ enabled: false })
  expect(await api.gitDefaults(conn, { action: 'fixChecks' })).toEqual({
    enabled: false,
    fields: { agentId: 'codex', agentArgs: '--verbose', surface: 'chat' },
    permission: 'ask',
    model: 'demo',
  })
  await expect(api.gitDefaults(conn, { action: 'branchName' })).rejects.toThrow()
  expect(rpc.mock.calls.map((c) => c[1])).toEqual(['settings.get', 'settings.get'])
})
