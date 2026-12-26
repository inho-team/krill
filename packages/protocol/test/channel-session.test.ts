import { expect, test } from 'vitest'
import { emptyChannels, messageSession, type ChannelMessage, type ChannelSnapshot } from '../src/index.js'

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
