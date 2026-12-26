import { expect, test } from 'vitest'
import type { AgentItem } from '../src/agent.js'
import { latestTurn, turnActivity } from '../src/turn-activity.js'
test('drops duplicate patches of the same call and tells renames apart from edits in separate turns', () => {
  const edit = { path: 'a', added: 2, removed: 1 }
  const summary = turnActivity([
    { kind: 'tool', id: '1', revision: 1, turnId: 'one', activity: { edits: [{ ...edit, callId: 'c' }] } },
    { kind: 'diff', id: '2', revision: 1, turnId: 'one', activity: { edits: [{ ...edit, owner: 'c' }] } },
    { kind: 'diff', id: '3', revision: 1, turnId: 'one', activity: { edits: [{ ...edit, oldPath: 'a', path: 'b' }] } },
    { kind: 'assistant', id: '4', revision: 1, turnId: 'one' },
    { kind: 'diff', id: '5', revision: 1, turnId: 'two', activity: { edits: [{ ...edit, path: 'b', deleted: true }] } },
  ])
  expect([...summary.keys()]).toEqual(['4', '5'])
  expect([...summary.get('4')!.files.values()]).toMatchObject([{ path: 'b', added: 4, removed: 2 }])
  expect(summary.get('5')!.files.get('b')).toMatchObject({ added: 2, removed: 1, deleted: true })
})

const edit = (id: string, path: string, turnId: string): AgentItem => ({
  kind: 'diff',
  id,
  revision: 1,
  turnId,
  activity: { edits: [{ path, added: 1, removed: 0 }] },
})

test('gives only the files of the last turn, most recently edited first, and only a running tool counts as in use', () => {
  const tool = (id: string, state: 'running' | 'completed') =>
    ({ kind: 'tool', id, revision: 1, turnId: 'two', tool: { name: 'Bash', input: id, state } }) as const
  const items = [edit('1', 'old', 'one'), edit('2', 'a', 'two'), edit('3', 'b', 'two'), edit('4', 'a', 'two')]
  const turn = latestTurn([...items, tool('ls', 'completed'), tool('test', 'running')])
  expect(turn.files).toMatchObject([
    { path: 'a', added: 2 },
    { path: 'b', added: 1 },
  ])
  expect(turn.tool?.input).toBe('test')
  expect(latestTurn([...items, { kind: 'user', id: '5', revision: 1, text: 'Next' }])).toEqual({ files: [] })
  expect(latestTurn([])).toEqual({ files: [] })
})
