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
test('모델 설정은 환경과 실행 인수를 공개하거나 바꾸지 않는다', () => {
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

test('실행 세부 정보에는 변수 이름과 명령 및 인수의 설정 여부만 포함한다', () => {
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
