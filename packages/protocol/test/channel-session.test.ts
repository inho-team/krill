import { expect, test } from 'vitest'
import { emptyChannels, messagePlace, messageSession, type ChannelMessage, type ChannelSnapshot } from '../src/index.js'

const at = { hostId: 'h', worktreeId: 'w', roomId: 'r', threadId: 't', agent: 'claude' as const }
const s: ChannelSnapshot = {
  ...emptyChannels(),
  runs: [
    {
      id: 'run',
      messageId: 't',
      origin: 't',
      memberId: 'a',
      ref: null,
      sessionId: 's-b',
      state: 'done',
      flow: { id: 'f', name: 'Video', runId: 'fr', number: 1, posted: 2, step: '' },
    },
  ],
  sessions: [
    { ...at, sessionId: 's-a', memberId: 'a', workflowRun: 'fr' },
    { ...at, sessionId: 's-b', memberId: 'b', workflowRun: 'fr' },
  ],
}
const said = (author: string, more: Partial<ChannelMessage> = {}): ChannelMessage => ({
  id: 'm',
  roomId: 'r',
  threadId: 't',
  author,
  name: author,
  text: '',
  at: 1,
  targets: [],
  runId: 'run',
  ...more,
})

test('an answer in a work procedure opens the session that wrote it, not the last session', () => {
  expect(messageSession(s, said('a'))?.sessionId).toBe('s-a')
  expect(messageSession(s, said('b'))?.sessionId).toBe('s-b')
  expect(messageSession(s, said('a', { sessionId: 's-b' }))?.sessionId).toBe('s-b')
  // A step that answered only in text, without a session, has no session to open.
  expect(messageSession(s, said('c'))).toBeUndefined()
})

test('files in an answer written in a bot folder open in the worktree where the worker ran', () => {
  const worker = (id: string, worktreeId: string | null) => ({
    id,
    title: id,
    agent: 'claude',
    state: 'done' as const,
    hostId: 'h',
    worktreeId,
    sessionId: id,
  })
  const place = (workers: ReturnType<typeof worker>[], ref: ChannelSnapshot['runs'][number]['ref']) =>
    messagePlace(
      {
        ...emptyChannels(),
        runs: [{ id: 'run', messageId: 't', origin: 't', memberId: 'a', ref, sessionId: 's', state: 'done', workers }],
        sessions: [{ ...at, worktreeId: 'bot', sessionId: 's', memberId: 'a', home: true }],
      },
      said('a', { sessionId: 's' }),
    )
  const linked = { hostId: 'h', worktreeId: 'linked' }
  expect(place([worker('1', 'new'), worker('2', 'new')], linked)?.worktreeId).toBe('new')
  expect(place([worker('1', 'new'), worker('2', 'other')], linked)).toEqual(linked)
  expect(place([worker('1', null)], linked)).toEqual(linked)
  expect(place([], null)).toBeUndefined()
  // A session opened directly in a worktree uses that worktree.
  expect(messagePlace(s, said('a'))?.worktreeId).toBe('w')
})
