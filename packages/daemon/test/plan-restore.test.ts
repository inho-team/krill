import { expect, test } from 'vitest'
import type { HostHello, HostSession } from '../src/host/client.js'
import { planRestore } from '../src/restore.js'
import type { SavedSession } from '../src/session-manager.js'

const base = { cwd: '/w', shell: 'sh', createdAt: '', cols: 80, rows: 24, gap: false }
const saved = (id: string, ptyId: number, pid: number, more: Partial<SavedSession> = {}): SavedSession => ({
  ...base,
  id,
  ptyId,
  pid,
  hostPid: 9,
  alive: true,
  ...more,
})
const shell = (ptyId: number, pid: number, sessionId?: string): HostSession => ({
  ptyId,
  pid,
  cols: 80,
  rows: 24,
  isAlive: true,
  ...(sessionId ? { meta: JSON.stringify({ sessionId }) } : {}),
})
const hello = (sessions: HostSession[], exitedSessions: HostHello['exitedSessions'] = []): HostHello => ({
  pid: 9,
  nextPtyId: 50,
  sessions,
  exitedSessions,
})
const plan = (s: SavedSession[], h: HostHello) => {
  const p = planRestore(s, h)
  return {
    live: p.live.map((m) => [m.saved.id, m.shell.pid]),
    exited: p.exited.map((m) => [m.saved.id, m.exitCode]),
    lost: p.lost.map((m) => m.id),
    done: p.done.map((m) => m.id),
    unknown: p.unknown.map((m) => m.pid),
  }
}
const none = { live: [], exited: [], lost: [], done: [], unknown: [] }

test('it is the same shell only if the host PID, ptyId and shell PID all match', () => {
  expect(plan([saved('a', 1, 100)], hello([shell(1, 100)]))).toEqual({ ...none, live: [['a', 100]] })
  expect(plan([saved('a', 1, 100)], hello([shell(1, 101)]))).toEqual({ ...none, lost: ['a'], unknown: [101] })
  expect(plan([saved('a', 1, 100, { hostPid: 8 })], hello([shell(1, 100)]))).toEqual({
    ...none,
    lost: ['a'],
    unknown: [100],
  })
})

test('if saved while the shell was starting, or the information is corrupt, finds it by meta', () => {
  const unsure = saved('a', 0, 0, { hostPid: 0 })
  expect(plan([unsure], hello([shell(1, 100, 'a')]))).toEqual({ ...none, live: [['a', 100]] })
  expect(plan([unsure], hello([shell(1, 100, 'b')]))).toEqual({ ...none, lost: ['a'], unknown: [100] })
})

test('does not attach if meta points to another session', () => {
  expect(plan([saved('a', 1, 100)], hello([shell(1, 100, 'b')]))).toEqual({ ...none, lost: ['a'], unknown: [100] })
})

test('a shell that ended gets its exit code, and a session that had already ended stays as it is', () => {
  const list = [saved('a', 1, 100), saved('b', 2, 200, { alive: false, exitCode: 3 })]
  expect(plan(list, hello([], [{ ptyId: 1, exitCode: 9 }]))).toEqual({ ...none, exited: [['a', 9]], done: ['b'] })
})
