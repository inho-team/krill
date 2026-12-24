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
