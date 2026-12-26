import { detailMutation, launchDetails } from '../src/launch-details.js'
import { expect, test } from 'vitest'
import { launchState, launchMutation } from '../src/launch-preferences.js'
const state = launchState({
  settings: {
    defaultTuiAgent: null,
    disabledTuiAgents: ['claude'],
    agentChoices: {
      defaults: { codex: { model: 'test', options: { effort: 'high' } } },
      userArgs: { codex: 'private' },
    },
    environmentNames: { codex: ['private'] },
  },
})
test('model settings neither expose nor change the environment and launch arguments', () => {
  expect(JSON.stringify(state)).not.toContain('private')
  expect(state.agents.find((a) => a.id === 'codex')).toMatchObject({ model: 'test', effort: 'high' })
  expect(launchMutation(state, { kind: 'effort', agent: 'codex', effort: 'medium' })).toEqual({
    type: 'launch-choices',
    agent: 'codex',
    patch: { options: { effort: 'medium' } },
  })
  expect(() => launchMutation(state, { kind: 'default', agent: 'claude' })).toThrow()
  expect(() => launchMutation(state, { kind: 'model', agent: 'codex', model: '--flag' })).toThrow()
  expect(() => launchMutation({ ...state, canChoose: false }, { kind: 'model', agent: 'codex', model: null })).toThrow()
})

test('launch details include only variable names and whether a command and arguments are set', () => {
  const settings = {
    agentCmdOverrides: { codex: 'private-command' },
    agentChoices: { userArgs: { codex: 'private-args' } },
    environmentNames: { codex: ['TOKEN'] },
    agentDefaultEnv: { codex: { TOKEN: 'private-value' } },
    agentPermission: { default: 'ask', overrides: {} },
  }
  const current = launchDetails({ settings }, 'codex')
  expect(JSON.stringify(current)).not.toContain('private')
  expect(current).toMatchObject({
    command: true,
    arguments: true,
    variables: ['TOKEN'],
    permissions: { base: 'ask', override: 'default' },
  })
  const common = { agent: 'codex', confirmed: true, revision: current.revision } as const
  expect(detailMutation(current, { ...common, kind: 'defaultPermission', choice: 'own' })).toEqual({
    type: 'permission',
    choice: 'own',
  })
  expect(detailMutation(current, { ...common, kind: 'agentPermission', choice: 'default' })).toEqual({
    type: 'permission',
    agent: 'codex',
    choice: 'default',
  })
  expect(() => detailMutation(current, { ...common, kind: 'agentPermission', choice: 'accept-edits' })).toThrow()
  expect(detailMutation(current, { ...common, kind: 'arguments', value: ' --test ' })).toEqual({
    type: 'launch-choices',
    agent: 'codex',
    userArgs: '--test',
  })
  expect(detailMutation(current, { ...common, kind: 'command', value: '' })).toEqual({
    type: 'command',
    agent: 'codex',
    value: '',
  })
  expect(detailMutation(current, { ...common, kind: 'setVariable', name: 'TOKEN', value: ' x ' })).toEqual({
    type: 'environment-set',
    agent: 'codex',
    name: 'TOKEN',
    value: ' x ',
  })
  expect(detailMutation(current, { ...common, kind: 'removeVariable', name: 'TOKEN' })).toEqual({
    type: 'environment-remove',
    agent: 'codex',
    name: 'TOKEN',
  })
  const updated = launchDetails({ settings: { ...settings, agentCmdOverrides: {} } }, 'codex')
  expect(() => detailMutation(updated, { ...common, kind: 'command', value: '' })).toThrow()
  const legacy = launchDetails({ settings: {} }, 'codex')
  expect(() => detailMutation(legacy, { ...common, revision: legacy.revision, kind: 'command', value: 'x' })).toThrow()
})

test("limits Orca's launch model list and sub-options per agent", () => {
  const settings = {
    defaultTuiAgent: null,
    disabledTuiAgents: [],
    agentChoices: {
      defaults: {
        codex: { model: 'gpt-5.6-luna' },
        claude: { model: 'opus', options: { fastMode: 'false' } },
        cursor: { model: 'claude-opus-4-8' },
      },
    },
  }
  const current = launchState({ settings })
  const menus = current.agents.flatMap((a) => (a.menu ? [a.menu] : []))
  expect(menus).toHaveLength(13)
  expect(menus.flatMap((m) => m.models)).toHaveLength(29)
  expect(launchMutation(current, { kind: 'model', agent: 'gemini', model: 'gemini-3.8-flash' })).toMatchObject({
    patch: { model: 'gemini-3.8-flash' },
  })
  expect(() => launchMutation(current, { kind: 'model', agent: 'dsh', model: 'no' })).toThrow()
  expect(() => launchMutation(current, { kind: 'effort', agent: 'codex', effort: 'ultra' })).toThrow()
  expect(() => launchMutation(current, { kind: 'effort', agent: 'gemini', effort: 'high' })).toThrow()
  expect(launchMutation(current, { kind: 'option', agent: 'claude', key: 'fastMode', value: 'true' })).toMatchObject({
    patch: { options: { fastMode: 'true' } },
  })
  expect(launchMutation(current, { kind: 'option', agent: 'cursor', key: 'thinking', value: null })).toMatchObject({
    patch: { options: { thinking: null } },
  })
  expect(() => launchMutation(current, { kind: 'option', agent: 'claude', key: 'fastMode', value: 'yes' })).toThrow()
  expect(current.agents.find((a) => a.id === 'cursor')?.menu?.options[0]?.route).toBe('terminals')
})

test('applies the device model list per agent and blocks unsupported effort and service tier changes', () => {
  const settings = {
    defaultTuiAgent: null,
    disabledTuiAgents: [],
    agentChoices: { defaults: { codex: { model: 'custom', options: { serviceTier: 'priority' } } } },
  }
  const catalog = {
    origin: 'probe' as const,
    models: [
      {
        id: 'custom',
        label: 'Custom',
        isDefault: true,
        efforts: [{ value: 'low', label: 'Low' }],
        serviceTiers: [{ value: 'priority', label: 'Fast' }],
      },
    ],
  }
  const current = launchState({ settings }, 'codex', catalog)
  const menu = current.agents.find((a) => a.id === 'codex')?.menu
  expect(menu?.models).toEqual([{ id: 'custom', label: 'Custom' }])
  expect(menu?.options.find((o) => o.key === 'serviceTier')?.current).toBe('priority')
  expect(current.agents.find((a) => a.id === 'claude')?.menu?.source).toBe('builtin')
  expect(() => launchMutation(current, { kind: 'effort', agent: 'codex', effort: 'high' }, catalog)).toThrow()
  expect(() =>
    launchMutation(current, { kind: 'option', agent: 'codex', key: 'serviceTier', value: 'unknown' }, catalog),
  ).toThrow()
  expect(
    launchMutation(current, { kind: 'option', agent: 'codex', key: 'serviceTier', value: 'priority' }, catalog),
  ).toMatchObject({ patch: { options: { serviceTier: 'priority' } } })
})
