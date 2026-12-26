import * as z from 'zod'

const NoteText = z.string().trim().min(1).max(8000)
const Line = z.number().int().min(1)

export const NoteInput = z
  .object({
    hostId: z.string().min(1),
    worktreeId: z.string().min(1),
    path: z.string().min(1),
    /** Which side's file the line belongs to. A deleted line is old. */
    side: z.enum(['old', 'new']),
    startLine: Line,
    endLine: Line,
    /** The code when the note was written. Used to check whether the line changed. */
    excerpt: z.string().max(20_000),
    text: NoteText,
  })
  .strict()
  .refine((n) => n.startLine <= n.endLine)
export type NoteInput = z.infer<typeof NoteInput>

export const NotePatch = z.object({ text: NoteText }).strict()
export type NotePatch = z.infer<typeof NotePatch>

/** A note on a line of the diff screen (state of Pitter's own). sent means the device confirmed receiving it. */
export type ReviewNote = NoteInput & { id: string; state: 'draft' | 'sent'; createdAt: number }
export type NotesSnapshot = { notes: ReviewNote[] }
export type NoteServerMessage = { v: 1; type: 'notes.changed' } & NotesSnapshot

/** Sends text to one chat of the worktree or to a new agent. */
export const SendToAgent = z
  .object({
    worktree: z.string().min(1),
    to: z.union([
      z.object({ sessionId: z.string().min(1) }).strict(),
      z.object({ agent: z.string().min(1).max(40) }).strict(),
    ]),
    text: z.string().trim().min(1).max(200_000),
    /** Notes included in this text. They are marked as sent only if they match the text the screen saw. */
    notes: z.array(z.object({ id: z.string(), text: z.string() }).strict()).max(500),
  })
  .strict()
export type SendToAgent = z.infer<typeof SendToAgent>
export type SentToAgent = { sessionId: string }
