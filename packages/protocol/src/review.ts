import * as z from 'zod'

const NoteText = z.string().trim().min(1).max(8000)
const Line = z.number().int().min(1)

export const NoteInput = z
  .object({
    hostId: z.string().min(1),
    worktreeId: z.string().min(1),
    path: z.string().min(1),
    /** 어느 쪽 파일의 줄인지. 지운 줄은 old다. */
    side: z.enum(['old', 'new']),
    startLine: Line,
    endLine: Line,
    /** 메모를 달 때의 코드. 줄이 바뀌었는지 확인하는 데 쓴다. */
    excerpt: z.string().max(20_000),
    text: NoteText,
  })
  .strict()
  .refine((n) => n.startLine <= n.endLine)
export type NoteInput = z.infer<typeof NoteInput>

export const NotePatch = z.object({ text: NoteText }).strict()
export type NotePatch = z.infer<typeof NotePatch>

/** 비교 화면의 줄에 단 메모(Pitter 고유 상태). sent는 기기가 받은 것이 확인된 메모다. */
export type ReviewNote = NoteInput & { id: string; state: 'draft' | 'sent'; createdAt: number }
export type NotesSnapshot = { notes: ReviewNote[] }
export type NoteServerMessage = { v: 1; type: 'notes.changed' } & NotesSnapshot

/** 워크트리의 채팅 하나, 또는 새 에이전트에게 글을 보낸다. */
export const SendToAgent = z
  .object({
    worktree: z.string().min(1),
    to: z.union([
      z.object({ sessionId: z.string().min(1) }).strict(),
      z.object({ agent: z.string().min(1).max(40) }).strict(),
    ]),
    text: z.string().trim().min(1).max(200_000),
    /** 이 글에 담은 메모. 화면이 본 글과 같을 때만 보낸 것으로 바꾼다. */
    notes: z.array(z.object({ id: z.string(), text: z.string() }).strict()).max(500),
  })
  .strict()
export type SendToAgent = z.infer<typeof SendToAgent>
export type SentToAgent = { sessionId: string }
