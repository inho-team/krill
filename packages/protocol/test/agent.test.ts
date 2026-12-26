import { describe, expect, test } from 'vitest'
import { ClientMessage } from '../src/index.js'

describe('agent messages', () => {
  test('parses agent client messages', () => {
    const ok = [
      { v: 1, type: 'agent.create', reqId: 'r1', hostId: 'h', worktreeId: 'w', agent: 'claude', text: 'hi' },
      {
        v: 1,
        type: 'agent.create',
        reqId: 'r1',
        hostId: 'h',
        worktreeId: 'w',
        agent: 'codex',
        text: 'hi',
        model: 'm',
        effort: 'high',
      },
      { v: 1, type: 'agent.attach', reqId: 'r2', hostId: 'h', sessionId: 's' },
      { v: 1, type: 'agent.detach', hostId: 'h', sessionId: 's' },
      { v: 1, type: 'agent.send', hostId: 'h', sessionId: 's', text: 'continue' },
      { v: 1, type: 'agent.stop', hostId: 'h', sessionId: 's' },
      { v: 1, type: 'agent.approve', hostId: 'h', sessionId: 's', itemId: 'i', revision: 3, optionId: 'o' },
      { v: 1, type: 'agent.options', reqId: 'r3', hostId: 'h', sessionId: 's' },
      { v: 1, type: 'agent.options', reqId: 'r3', hostId: 'h', agent: 'claude', worktreeId: 'w' },
      { v: 1, type: 'agent.setOption', hostId: 'h', sessionId: 's', key: 'model', value: 'opus' },
      { v: 1, type: 'agent.close', hostId: 'h', sessionId: 's' },
      { v: 1, type: 'agent.terminal', reqId: 'r4', hostId: 'h', sessionId: 's' },
    ]
    for (const m of ok) expect(ClientMessage.safeParse(m).success, JSON.stringify(m)).toBe(true)
    expect(
      ClientMessage.safeParse({ v: 1, type: 'agent.setOption', hostId: 'h', sessionId: 's', key: 'x', value: 'y' })
        .success,
    ).toBe(false)
  })

  test('rejects send over 256k', () => {
    const text = 'a'.repeat(256 * 1024 + 1)
    expect(ClientMessage.safeParse({ v: 1, type: 'agent.send', hostId: 'h', sessionId: 's', text }).success).toBe(false)
  })
})
