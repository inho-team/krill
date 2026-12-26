import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { NoteInput, NotesSnapshot, ReviewNote } from '@pitter/protocol'
import type { Store } from '../storage/store.js'

export class NoteNotFound extends Error {}
/** Beyond this, the list sent to every screen becomes too large. */
export class TooManyNotes extends Error {}
const MAX_NOTES = 1000

/** Line notes in the diff view (Pitter's own state). Every change announces a snapshot via 'notes'. */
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
    if (this.notes.length >= MAX_NOTES)
      throw new TooManyNotes('There are too many notes. Delete notes you have sent, then add more.')
    const note: ReviewNote = { ...input, id: randomUUID(), state: 'draft', createdAt: this.now() }
    this.save(note)
    this.notes = [...this.notes, note]
    return this.changed()
  }

  /** A note whose text was edited counts as not sent yet. */
  edit(id: string, text: string): NotesSnapshot {
    const old = this.notes.find((n) => n.id === id)
    if (!old) throw new NoteNotFound('This note was already deleted.')
    this.replace({ ...old, text, state: 'draft' })
    return this.changed()
  }

  delete(id: string): NotesSnapshot {
    this.drop((n) => n.id === id)
    return this.snapshot()
  }

  /** Leaves notes that were edited during sending. */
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

  /** Discards the notes of a device whose connection was deleted. */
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
