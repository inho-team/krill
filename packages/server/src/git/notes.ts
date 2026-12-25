import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { NoteInput, NotesSnapshot, ReviewNote } from '@pitter/protocol'
import type { Store } from '../storage/store.js'

export class NoteNotFound extends Error {}
/** 넘치면 모든 화면에 보내는 목록이 너무 커진다. */
export class TooManyNotes extends Error {}
const MAX_NOTES = 1000

/** 비교 화면의 줄 메모(Pitter 고유 상태). 바뀔 때마다 'notes'로 스냅샷을 알린다. */
export class NotesService extends EventEmitter {
  private notes: ReviewNote[]

  constructor(
    private readonly store: Pick<Store, 'notes' | 'transaction'>,
    private readonly now: () => number = Date.now,
  ) {
    super()
    this.notes = store.notes.list()
  }

  snapshot(): NotesSnapshot {
    return { notes: [...this.notes] }
  }

  create(input: NoteInput): NotesSnapshot {
    if (this.notes.length >= MAX_NOTES) throw new TooManyNotes('메모가 너무 많다. 보낸 메모를 지운 뒤 다시 단다.')
    const note: ReviewNote = { ...input, id: randomUUID(), state: 'draft', createdAt: this.now() }
    this.save(note)
    this.notes = [...this.notes, note]
    return this.changed()
  }

  /** 글을 고친 메모는 아직 보내지 않은 것이다. */
  edit(id: string, text: string): NotesSnapshot {
    const old = this.notes.find((n) => n.id === id)
    if (!old) throw new NoteNotFound('이미 지운 메모다.')
    this.replace({ ...old, text, state: 'draft' })
    return this.changed()
  }

  delete(id: string): NotesSnapshot {
    this.drop((n) => n.id === id)
    return this.snapshot()
  }

  /** 보내는 사이에 고친 메모는 그대로 둔다. */
  markSent(sent: { id: string; text: string }[]): void {
    const hit = this.notes.filter((n) => sent.some((s) => s.id === n.id && s.text === n.text))
    if (!hit.length) return
    const updates = new Map(hit.map((n) => [n.id, { ...n, state: 'sent' as const }]))
    this.store.transaction(() => {
      for (const note of updates.values()) this.save(note)
    })
    this.notes = this.notes.map((n) => updates.get(n.id) ?? n)
    this.changed()
  }

  dropWorktree(hostId: string, worktreeId: string): void {
    this.drop((n) => n.hostId === hostId && n.worktreeId === worktreeId)
  }

  /** 연결을 지운 기기의 메모를 버린다. */
  keepHosts(ids: string[]): void {
    this.drop((n) => !ids.includes(n.hostId))
  }

  private drop(gone: (n: ReviewNote) => boolean): void {
    const out = this.notes.filter(gone)
    if (!out.length) return
    this.store.transaction(() => {
      for (const n of out) this.store.notes.delete(n.id)
    })
    this.notes = this.notes.filter((n) => !gone(n))
    this.changed()
  }

  private replace(note: ReviewNote): void {
    this.save(note)
    this.notes = this.notes.map((n) => (n.id === note.id ? note : n))
  }

  private save(n: ReviewNote): void {
    this.store.notes.save(n.id, n, n.createdAt)
  }

  private changed(): NotesSnapshot {
    const snap = this.snapshot()
    this.emit('notes', snap)
    return snap
  }
}
