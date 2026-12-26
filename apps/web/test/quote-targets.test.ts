import { expect, test, vi } from 'vitest'
import { createPitterStore, type AgentTab } from '../src/api/store.js'
import { quoteTargets } from '../src/terminal/quote-targets.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'
const source = { hostId: 'h1', terminalId: 'term-1', title: 'zsh' }
const ref = { hostId: 'h1', worktreeId: 'wt-main' }
async function setup() {
  const fake = fakeClient({ hosts: [connectedHost(), connectedHost({ id: 'h2' })], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  store.start()
  await new Promise((r) => setTimeout(r, 0))
  store.attachTerminal(source.hostId, source.terminalId, source.title)
  const update = (sessions = [summary()]) =>
    fake.emit({ type: 'agents.changed', v: 1, hostId: 'h1', sessions, available: ['codex'] })
  update()
  return { fake, store, update, list: () => quoteTargets(store, source) }
}

test('opens only conversations of the same device and worktree, and takes a quote only once', async () => {
  const { fake, store, update, list } = await setup()
  store.startAgent({ ...ref, hostId: 'h2' }, 'codex')
  store.startAgent({ ...ref, worktreeId: 'wt-tabs' }, 'claude')
  update([
    summary(),
    summary({ worktreeId: 'wt-tabs', sessionId: 'other' }),
    summary({ sessionId: 'term-1', terminalId: 'term-1' }),
  ])
  const choices = list()
  expect(choices.targets.map((t) => t.title)).toEqual(['Fix the build'])
  expect(choices.engines).toEqual(['codex'])
  expect(choices.start('claude', 'hidden')).toBe(false)
  expect(choices.targets[0]!.add('quoted text')).toBe(true)
  const tab = store.get().tabs.at(-1) as AgentTab
  expect(tab.sessionId).toBe('s1')
  expect(JSON.stringify(store.get())).not.toContain('quoted text')
  expect(store.takeAgentQuote(tab)).toBe('quoted text')
  expect(store.takeAgentQuote(tab)).toBeUndefined()
  expect(list().targets).toHaveLength(1)
  expect(list().targets[0]!.add('again')).toBe(true)
  expect(store.takeAgentQuote(tab)).toBe('again')
  expect(list().start('codex', 'new draft')).toBe(true)
  const draft = store.get().tabs.at(-1) as AgentTab
  expect(draft.sessionId).toBeUndefined()
  expect(store.takeAgentQuote(draft)).toBe('new draft')
  expect(
    fake.sent.some((m) => ['agent.create', 'agent.send', 'terminal.input', 'terminal.chat'].includes(m.type)),
  ).toBe(false)
})

test('does not quote into a tab closed before choosing or a session moved to another worktree', async () => {
  const { store, update, list } = await setup()
  const initial = list()
  update([summary({ worktreeId: 'wt-tabs' })])
  expect(initial.targets[0]!.add('left out')).toBe(false)
  store.startAgent(ref, 'codex')
  const draft = list().targets[0]!
  store.closeTab(store.get().activeTabId!)
  expect(draft.add('left out')).toBe(false)
  expect(store.get().tabs).toHaveLength(1)
})

test('if the run is replaced after the menu opened, does not quote even into the same terminal number', async () => {
  const { store, list } = await setup()
  const memory = store.terminalMemory(source)
  const action = {
    identity: { sessionId: 's', agent: 'codex', incarnation: 'old' },
    open: false,
    disabled: false,
    run: vi.fn(),
    addQuote: vi.fn(),
  }
  memory.registerSwitch(action)
  const old = list().targets[0]!
  const next = { ...action, identity: { ...action.identity, incarnation: 'new' }, addQuote: vi.fn() }
  memory.registerSwitch(next)
  expect(old.add('left out')).toBe(false)
  expect(action.addQuote).not.toHaveBeenCalled()
  expect(next.addQuote).not.toHaveBeenCalled()
  expect(list().targets[0]!.add('선택')).toBe(true)
  expect(next.addQuote).toHaveBeenCalledWith('선택')
})
