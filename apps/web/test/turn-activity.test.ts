import { expect, test } from 'vitest'
import { turnActivity } from '../src/agent/turn-activity.js'
test('같은 호출의 중복 패치는 빼고 이름 변경과 별도 턴의 수정을 구분한다', () => {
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
