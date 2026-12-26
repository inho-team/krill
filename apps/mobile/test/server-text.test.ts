import { afterEach, describe, expect, test } from 'vitest'
import { RequestFailed } from '../src/connection/api'
import { reviewReply, serverText, showServerTextIn } from '../src/i18n/server-text'
import { heldId } from '../src/state/attach'
import { LiveError } from '../src/state/live'

afterEach(() => showServerTextIn('en'))

describe.each([
  ['ko', '워크트리가 없다: a/b', '파일 하나는 50MB까지다.', '[재검수 통과]\nok'],
  ['en', 'No such worktree: a/b', 'A single file can be up to 50 MB.', '[Re-review passed]\nok'],
] as const)('server text in %s', (lang, gone, big, passed) => {
  test('a refused request, a socket error and an upload keep their codes', () => {
    showServerTextIn(lang)
    const e = new RequestFailed('refused', 'No such worktree: a/b', 'bad_request', 400)
    expect([e.message, e.detail, e.code, e.status]).toEqual([gone, gone, 'bad_request', 400])
    const live = new LiveError('internal', 'No such worktree: a/b')
    expect([live.message, live.code]).toEqual([gone, 'internal'])
    expect(heldId(413, '{"code":"bad_request","message":"A single file can be up to 50 MB."}')).toEqual({ why: big })
    expect(reviewReply('[Re-review passed]\nok')).toBe(passed)
  })

  test('failures without server text and text from elsewhere stay as they are', () => {
    showServerTextIn(lang)
    expect(new RequestFailed('unreachable')).toMatchObject({ message: 'unreachable' })
    expect(new RequestFailed('unreachable').detail).toBeUndefined()
    expect(serverText('fatal: not a git repository')).toBe('fatal: not a git repository')
  })
})
