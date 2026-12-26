import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OrcaRpcError, SendOutcomeUnknown } from '@pitter/orca-client'
import type { NotesSnapshot } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { screen, startTestServer } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function rig(over: Parameters<typeof startTestServer>[0] = {}, dataDir?: string) {
  const t = await startTestServer(over, dataDir ? { dataDir } : {})
  close = t.server.close
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${t.server.url}/api/v1${path}`, {
      method,
      headers: { ...t.auth, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: r.status, body: (await r.json()) as NotesSnapshot & { code?: string; sessionId?: string } }
  }
  const { body: host } = await call('POST', '/hosts', { name: 'mac', pairingCode: 'orca://pair?x' })
  const id = (host as unknown as { id: string }).id
  const note = (over = {}) => ({
    hostId: id,
    worktreeId: 'wt-1',
    path: 'src/a.ts',
    side: 'new',
    startLine: 3,
    endLine: 4,
    excerpt: 'a\nb',
    text: 'Please rename this',
    ...over,
  })
  return { ...t, id, call, note, called: (m: string) => t.fake.agentCalls.filter((c) => c.method === m) }
}

test('adding, editing and deleting a note tells every screen, and it stays after a restart', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'krill-notes-'))
  const t = await rig({}, dataDir)
  const s = await screen(t.server.url)
  const made = await t.call('POST', '/notes', t.note())
  expect(made.body.notes).toMatchObject([{ ...t.note(), state: 'draft' }])
  const { id } = made.body.notes[0]!
  await vi.waitFor(() => expect(s.ofType('notes.changed').at(-1)!.notes).toHaveLength(1))
  await t.call('PATCH', `/notes/${id}`, { text: 'Edited text' })
  await vi.waitFor(() => expect(s.ofType('notes.changed').at(-1)!.notes[0]!.text).toBe('Edited text'))
  s.ws.close()
  await t.server.close()

  const again = await startTestServer({}, { dataDir })
  close = again.server.close
  const s2 = await screen(again.server.url)
  await vi.waitFor(() => expect(s2.ofType('notes.changed').at(-1)!.notes).toMatchObject([{ id, text: 'Edited text' }]))
  const gone = await fetch(`${again.server.url}/api/v1/notes/${id}`, { method: 'DELETE', headers: again.auth })
  expect(await gone.json()).toEqual({ notes: [] })
  s2.ws.close()
})

test('does not add a note with a wrong format or an unknown device', async () => {
  const t = await rig()
  for (const bad of [{ text: ' ' }, { startLine: 5 }, { startLine: 0 }, { hostId: 'none' }, { side: 'left' }])
    expect((await t.call('POST', '/notes', t.note(bad))).status).toBe(400)
  expect((await t.call('PATCH', '/notes/none', { text: 'x' })).status).toBe(404)
})

test('changes to a sent note only after an open chat received it', async () => {
  const t = await rig()
  const { id } = (await t.call('POST', '/notes', t.note())).body.notes[0]!
  const s = await screen(t.server.url)
  const r = await t.call('POST', `/hosts/${t.id}/agent-message`, {
    worktree: 'wt-1',
    to: { sessionId: 'sess-1' },
    text: 'This is a note',
    notes: [{ id, text: 'Please rename this' }],
  })
  expect(r).toEqual({ status: 200, body: { sessionId: 'sess-1' } })
  expect(t.called('send')[0]!.args.slice(0, 3)).toEqual(['sess-1', 0, 'This is a note'])
  await vi.waitFor(() => expect(s.ofType('notes.changed').at(-1)!.notes[0]!.state).toBe('sent'))
  // Once edited, it is a note that has to be sent again.
  expect((await t.call('PATCH', `/notes/${id}`, { text: 'again' })).body.notes[0]!.state).toBe('draft')
  s.ws.close()
})

test('also sends to a new agent, and does not mark a note edited meanwhile as sent', async () => {
  const t = await rig()
  const { id } = (await t.call('POST', '/notes', t.note())).body.notes[0]!
  await t.call('PATCH', `/notes/${id}`, { text: 'New text' })
  const r = await t.call('POST', `/hosts/${t.id}/agent-message`, {
    worktree: 'wt-1',
    to: { agent: 'claude' },
    text: 'This is a note',
    notes: [{ id, text: 'Please rename this' }],
  })
  expect(r.body).toEqual({ sessionId: 'sess-new' })
  expect(t.called('create')[0]!.args[0]).toMatchObject({ worktreeId: 'wt-1', agent: 'claude', text: 'This is a note' })
  expect((await t.call('DELETE', '/notes/none')).body.notes[0]!.state).toBe('draft')
})

test('does not change to a sent note when it was not received or that is unknown', async () => {
  for (const [error, code] of [
    [new OrcaRpcError('agentSession.send', 'session_not_found', 'gone'), 'orca_error'],
    [new SendOutcomeUnknown('agentSession.send', new Error('closed')), 'outcome_unknown'],
  ] as const) {
    const t = await rig({ sendAgentMessage: () => Promise.reject(error) })
    const { id, text } = (await t.call('POST', '/notes', t.note())).body.notes[0]!
    const r = await t.call('POST', `/hosts/${t.id}/agent-message`, {
      worktree: 'wt-1',
      to: { sessionId: 'sess-1' },
      text: 'x',
      notes: [{ id, text }],
    })
    expect([r.status, r.body.code]).toEqual([502, code])
    expect((await t.call('DELETE', '/notes/none')).body.notes[0]!.state).toBe('draft')
    await t.server.close()
    close = undefined
  }
})

test('deleting a device connection deletes the notes of that device too', async () => {
  const t = await rig()
  await t.call('POST', '/notes', t.note())
  await t.call('DELETE', `/hosts/${t.id}`)
  expect((await t.call('DELETE', '/notes/none')).body.notes).toEqual([])
})
