import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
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

test('기존 문서를 종류별로 한 번만 옮기고 정렬 순서와 알 수 없는 문서를 유지한다', () => {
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

test('이전 도중 오류가 나면 테이블 생성과 원본 삭제, 버전 변경을 모두 취소한다', () => {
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

test('버전 1의 DB에 도구 테이블을 더하고, 다시 열어도 그대로다', () => {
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

test('버전 5의 DB에 질문 기록 테이블을 더한다. 실패하면 되돌리고, 다시 열면 이어서 옮긴다', () => {
  const { dir, db } = legacy()
  openStore(dir).close()
  db.exec(
    'DROP TABLE knowledge_answers; DROP TABLE session_marks; DROP TABLE transfers; DROP TABLE transfer_plans; DROP TABLE mail_accounts; DROP TABLE mail_secrets; PRAGMA user_version=5',
  )
  db.exec(`INSERT INTO tickets(id,value,created_at) VALUES ('a','{"id":"a","number":1}',1)`)
  db.exec(`INSERT INTO scenes(id,value,created_at) VALUES ('s','{"id":"s"}',1)`)
  // 같은 이름의 테이블이 있으면 이전이 실패한다.
  db.exec('CREATE TABLE knowledge_answers (x)')
  expect(() => openStore(dir)).toThrow(/knowledge_answers/)
  expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(5)
  db.exec('DROP TABLE knowledge_answers')
  const answer = {
    id: 'answer01',
    topicId: 'topic001',
    threadId: 'answer01',
    question: '환불은 며칠 걸리나',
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

test('버전 6의 DB에 채팅을 멈춘 기록 테이블을 더하고 질문 기록은 그대로 둔다. 실패하면 되돌린다', () => {
  const { dir, db } = legacy()
  const answer = {
    id: 'answer01',
    topicId: 'topic001',
    threadId: 'answer01',
    question: '환불은 며칠 걸리나',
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
  // 같은 이름의 테이블이 있으면 이전이 실패한다.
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

test('지원하는 버전보다 새 DB는 수정하지 않는다', () => {
  const { dir, db } = legacy()
  db.exec('PRAGMA user_version=999')
  expect(() => openStore(dir)).toThrow(/999/)
  expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(999)
})

test('티켓 저장 실패 시 번호와 메모리 상태를 되돌리고 같은 번호로 다시 만든다', () => {
  const store = tempStore()
  const tickets = new TicketsService(store, new TeamsService(store))
  vi.spyOn(store.tickets, 'save').mockImplementationOnce(() => {
    throw new Error('쓰기 실패')
  })
  expect(() => tickets.create({ title: '첫 작업' })).toThrow('쓰기 실패')
  expect(store.counters.list()).toEqual([])
  expect(tickets.snapshot().tickets).toEqual([])
  expect(tickets.create({ title: '다시 시도' }).tickets[0]?.number).toBe(1)
})

test('팀원 삭제 마지막 단계가 실패하면 소속과 티켓, 워크플로우를 유지하고 알림도 보내지 않는다', () => {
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
  const id = teams.createMember({ name: '팀원', engine: 'codex' }).members[0]!.id
  teams.createTeam({ name: '개발', color: 'purple', memberIds: [id], leadId: id })
  tickets.create({ title: '작업', assigneeId: id })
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
    throw new Error('쓰기 실패')
  })
  expect(() => teams.deleteMember(id)).toThrow('쓰기 실패')
  expect(snapshot()).toEqual(before)
  expect(changed).not.toHaveBeenCalled()
  teams.deleteMember(id)
  expect(store.members.list()).toEqual([])
  expect(store.workflows.list()).toEqual([])
  expect(store.tickets.list()[0]?.assigneeId).toBeNull()
  expect(store.teams.list()[0]?.memberIds).toEqual([])
  expect(changed).toHaveBeenCalledTimes(3)
})
