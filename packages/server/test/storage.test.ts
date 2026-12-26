import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { openStore } from '../src/storage/store.js'
import { TeamsService } from '../src/teams/teams.js'
import { TicketsService } from '../src/teams/tickets.js'
import { WorkflowsService } from '../src/workflows/workflows.js'
import { tempStore } from './temp-store.js'

function legacy() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-legacy-'))
  const db = new DatabaseSync(join(dir, 'pitter.db'))
  onTestFinished(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  db.exec(
    `CREATE TABLE docs(kind TEXT NOT NULL,id TEXT NOT NULL,value TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(kind,id))`,
  )
  return { db, dir }
}

test('removed and replaced values leave nothing in the file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-erase-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const store = openStore(dir)
  // Enough rows to split and merge pages, and a value that needs pages of its own.
  const ids = Array.from({ length: 400 }, (_, i) => `row-${i}`)
  const value = (i: number) => (i % 50 ? `erase-me-${'x'.repeat(i)}` : `erase-me-${'x'.repeat(9000)}`)
  ids.forEach((id, i) => store.mailSecrets.save(id, { id, password: value(i) }, i))
  ids.forEach((id, i) => i % 3 === 0 && store.mailSecrets.save(id, { id, password: 'kept' }, i))
  ids.forEach((id, i) => i % 3 !== 0 && store.mailSecrets.delete(id))
  store.close()
  expect(readdirSync(dir)).toEqual(['pitter.db'])
  expect(readFileSync(join(dir, 'pitter.db')).includes('erase-me')).toBe(false)
})

test('moves existing documents by kind only once, and keeps the sort order and unknown documents', () => {
  const { dir, db } = legacy()
  db.exec(`INSERT INTO docs VALUES ('ticket','b','{"id":"b","number":2}',1),('ticket','a','{"id":"a","number":1}',1),
 ('assistant-home','main','"home"',0),('future','a','{}',3)`)
  for (let i = 0; i < 2; i++) {
    const store = openStore(dir)
    try {
      expect(store.tickets.list().map((t) => t.id)).toEqual(['a', 'b'])
      expect(store.assistantHome.list()).toEqual(['home'])
      expect(db.prepare('SELECT number FROM tickets ORDER BY id').all()).toEqual([{ number: 1 }, { number: 2 }])
      expect(db.prepare('SELECT * FROM docs').all()).toEqual([{ kind: 'future', id: 'a', value: '{}', created_at: 3 }])
      expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(9)
    } finally {
      store.close()
    }
  }
})

test('an error during the move undoes the table creation, the deletion of originals and the version change', () => {
  const { dir, db } = legacy()
  db.exec(`INSERT INTO docs VALUES ('team','a','{}',0),('task','b','broken',1)`)
  expect(() => openStore(dir)).toThrow()
  expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(0)
  expect(db.prepare('SELECT count(*) AS n FROM docs').get()?.n).toBe(2)
  expect(db.prepare("SELECT name FROM sqlite_master WHERE name='teams'").get()).toBeUndefined()
  db.exec("UPDATE docs SET value='{}' WHERE kind='task'")
  openStore(dir).close()
  expect(db.prepare("SELECT name FROM sqlite_master WHERE name='docs'").get()).toBeUndefined()
})

test('adds the tool tables to a version 1 DB, and stays the same when reopened', () => {
  const { dir, db } = legacy()
  openStore(dir).close()
  db.exec(
    'DROP TABLE bot_tools; DROP TABLE bot_tool_versions; DROP TABLE video_jobs; DROP TABLE connections; DROP TABLE connection_secrets; DROP TABLE connection_host_keys; DROP TABLE scenes; DROP TABLE knowledge_answers; DROP TABLE session_marks; DROP TABLE transfers; DROP TABLE transfer_plans; DROP TABLE mail_accounts; DROP TABLE mail_secrets; PRAGMA user_version=1',
  )
  db.exec(`INSERT INTO tickets(id,value,created_at) VALUES ('a','{"id":"a","number":1}',1)`)
  for (let i = 0; i < 2; i++) {
    const store = openStore(dir)
    try {
      expect(store.tickets.list().map((t) => t.id)).toEqual(['a'])
      if (i === 0) store.botToolVersions.save('t:1', { toolId: 't', n: 1, files: { 'tool.json': '{}' } }, 1)
      expect(store.botTools.list()).toEqual([])
      expect(store.botToolVersions.list()).toHaveLength(1)
      expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(9)
    } finally {
      store.close()
    }
  }
})

test('adds the question record table to a version 5 DB; a failure is undone, and reopening moves it on from there', () => {
  const { dir, db } = legacy()
  openStore(dir).close()
  db.exec(
    'DROP TABLE knowledge_answers; DROP TABLE session_marks; DROP TABLE transfers; DROP TABLE transfer_plans; DROP TABLE mail_accounts; DROP TABLE mail_secrets; PRAGMA user_version=5',
  )
  db.exec(`INSERT INTO tickets(id,value,created_at) VALUES ('a','{"id":"a","number":1}',1)`)
  db.exec(`INSERT INTO scenes(id,value,created_at) VALUES ('s','{"id":"s"}',1)`)
  // The move fails when a table with the same name exists.
  db.exec('CREATE TABLE knowledge_answers (x)')
  expect(() => openStore(dir)).toThrow(/knowledge_answers/)
  expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(5)
  db.exec('DROP TABLE knowledge_answers')
  const answer = {
    id: 'answer01',
    topicId: 'topic001',
    threadId: 'answer01',
    question: 'how many days does a refund take',
    status: 'done' as const,
    sentences: [],
    notFound: true,
    sent: [],
    createdAt: 1,
  }
  for (let i = 0; i < 2; i++) {
    const store = openStore(dir)
    try {
      if (i === 0) store.knowledgeAnswers.save(answer.id, answer, answer.createdAt)
      expect(store.knowledgeAnswers.list()).toEqual([answer])
      expect(store.tickets.list()).toHaveLength(1)
      expect(store.scenes.list()).toEqual([{ id: 's' }])
      expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(9)
    } finally {
      store.close()
    }
  }
})

test('adds the table of chat stop records to a version 6 DB and leaves the question records alone; a failure is undone', () => {
  const { dir, db } = legacy()
  const answer = {
    id: 'answer01',
    topicId: 'topic001',
    threadId: 'answer01',
    question: 'how many days does a refund take',
    status: 'done' as const,
    sentences: [],
    notFound: true,
    sent: [],
    createdAt: 1,
  }
  const before = openStore(dir)
  before.knowledgeAnswers.save(answer.id, answer, answer.createdAt)
  before.close()
  const rows = () => db.prepare('SELECT * FROM knowledge_answers').all()
  const saved = rows()
  expect(saved).toHaveLength(1)
  // The move fails when a table with the same name exists.
  db.exec(
    'DROP TABLE session_marks; DROP TABLE transfers; DROP TABLE transfer_plans; DROP TABLE mail_accounts; DROP TABLE mail_secrets; PRAGMA user_version=6; CREATE TABLE session_marks (x)',
  )
  expect(() => openStore(dir)).toThrow(/session_marks/)
  expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(6)
  expect(rows()).toEqual(saved)
  db.exec('DROP TABLE session_marks')
  for (let i = 0; i < 2; i++) {
    const store = openStore(dir)
    try {
      expect(store.sessionMarks.list()).toEqual([])
      expect(store.knowledgeAnswers.list()).toEqual([answer])
      expect(rows()).toEqual(saved)
      expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(9)
    } finally {
      store.close()
    }
  }
})

test('does not modify a DB newer than the supported version', () => {
  const { dir, db } = legacy()
  db.exec('PRAGMA user_version=999')
  expect(() => openStore(dir)).toThrow(/999/)
  expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(999)
})

test('when saving a ticket fails, restores the number and the state in memory and creates it again with the same number', () => {
  const store = tempStore()
  const tickets = new TicketsService(store, new TeamsService(store))
  vi.spyOn(store.tickets, 'save').mockImplementationOnce(() => {
    throw new Error('write failed')
  })
  expect(() => tickets.create({ title: 'First work' })).toThrow('write failed')
  expect(store.counters.list()).toEqual([])
  expect(tickets.snapshot().tickets).toEqual([])
  expect(tickets.create({ title: 'Try again' }).tickets[0]?.number).toBe(1)
})

test('when the last step of deleting a member fails, keeps the membership, tickets and workflows and sends no notice', () => {
  const store = tempStore()
  const teams = new TeamsService(store)
  const tickets = new TicketsService(store, teams)
  const workflows = new WorkflowsService(store, {
    team: (id) => teams.team(id),
    member: (id) => teams.member(id),
    people: () => [],
  })
  teams.on('memberDeleted', (id: string) => {
    tickets.unassign(id)
    workflows.dropOwner('member', id)
  })
  const id = teams.createMember({ name: 'Member', engine: 'codex' }).members[0]!.id
  teams.createTeam({ name: 'Development', color: 'purple', memberIds: [id], leadId: id })
  tickets.create({ title: 'Work', assigneeId: id })
  workflows.ensure('member', id)
  const snapshot = () => [
    teams.snapshot(),
    tickets.snapshot(),
    workflows.snapshot(),
    store.members.list(),
    store.teams.list(),
    store.tickets.list(),
    store.workflows.list(),
  ]
  const before = snapshot()
  const changed = vi.fn()
  teams.on('teams', changed)
  tickets.on('tickets', changed)
  workflows.on('deleted', changed)
  vi.spyOn(store.teams, 'save').mockImplementationOnce(() => {
    throw new Error('write failed')
  })
  expect(() => teams.deleteMember(id)).toThrow('write failed')
  expect(snapshot()).toEqual(before)
  expect(changed).not.toHaveBeenCalled()
  teams.deleteMember(id)
  expect(store.members.list()).toEqual([])
  expect(store.workflows.list()).toEqual([])
  expect(store.tickets.list()[0]?.assigneeId).toBeNull()
  expect(store.teams.list()[0]?.memberIds).toEqual([])
  expect(changed).toHaveBeenCalledTimes(3)
})
