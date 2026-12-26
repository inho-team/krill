import * as z from 'zod'

// Knowledge: collects sources per topic and gets answers with positions in the source text (design: pitter-wiki).

/** Size limit of one file. */
export const KNOWLEDGE_FILE_MAX = 50 * 1024 * 1024
/** Length limit of one question (characters). */
export const KNOWLEDGE_QUESTION_MAX = 4000
/** Length limit of pasted text (characters). Longer text is added as a file. */
export const KNOWLEDGE_PASTE_MAX = 1_000_000

/** IDs of topics, sources and answers. They are also used as folder names, so only letters and digits are accepted. */
const Id = z.string().regex(/^[a-z0-9]{8,32}$/, 'The ID is not valid.')
const Time = z.int().min(0)

/** A topic name becomes the name of a folder inside the knowledge folder. Names that leave the folder or are hidden are not accepted. */
export const KnowledgeTopicName = z
  .string()
  .normalize('NFC')
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^/\\:\p{Cc}]+$/u, 'The name cannot contain /, \\, : or control characters.')
  .regex(/^[^.]/, 'The name cannot start with a dot.')
  .regex(/[^.]$/, 'The name cannot end with a dot.')

/** dev: development knowledge, study: study material, work: work knowledge. */
export const KnowledgeTopicKind = z.enum(['dev', 'study', 'work'])
export type KnowledgeTopicKind = z.infer<typeof KnowledgeTopicKind>

export const KnowledgeTopic = z.object({
  id: Id,
  name: KnowledgeTopicName,
  kind: KnowledgeTopicKind,
  /** Whether the sources of this topic may be sent to AI. */
  ai: z.boolean(),
  createdAt: Time,
})
export type KnowledgeTopic = z.infer<typeof KnowledgeTopic>

export const KnowledgeTopicCreate = z.object({ name: KnowledgeTopicName, kind: KnowledgeTopicKind }).strict()
export type KnowledgeTopicCreate = z.infer<typeof KnowledgeTopicCreate>

/** Work knowledge starts without being sent to AI. The user turns it on after checking the company rules. */
export const knowledgeStartsWithAi = (kind: KnowledgeTopicKind) => kind !== 'work'

export const KnowledgeSourceKind = z.enum(['text', 'csv', 'pdf', 'web'])
export type KnowledgeSourceKind = z.infer<typeof KnowledgeSourceKind>

export const KnowledgeSourceStatus = z.enum(['reading', 'ready', 'unreadable'])
export type KnowledgeSourceStatus = z.infer<typeof KnowledgeSourceStatus>

/** Why the text could not be read. blocked is an address that points to this computer or an internal network. */
export const KnowledgeReason = z.enum(['no_text', 'locked', 'broken', 'too_big', 'blocked', 'timeout', 'network'])
export type KnowledgeReason = z.infer<typeof KnowledgeReason>

export const KnowledgeUrl = z
  .string()
  .trim()
  .max(2048)
  .regex(/^https?:\/\/[^\s\p{Cc}]+$/iu, 'Not an http or https address.')

export const KnowledgeSource = z.object({
  id: Id,
  topicId: Id,
  kind: KnowledgeSourceKind,
  title: z.string().min(1).max(200),
  /** Address of the web page. */
  url: KnowledgeUrl.optional(),
  /** When it was fetched. */
  addedAt: Time,
  /** SHA-256 of the contents. For web pages it is based on the extracted body, so it exists only after reading finishes. */
  hash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  /** Whether this source may be sent to AI. It is sent only if the topic's `ai` is on too. */
  ai: z.boolean(),
  /** An earlier version of the same address. Search and questions use only the new version. */
  replaces: Id.optional(),
  /** Name of the file kept as received. Absent for web pages before they are fetched. */
  original: z
    .string()
    .regex(/^original\.[a-z0-9]{1,8}$/)
    .optional(),
  status: KnowledgeSourceStatus,
  reason: KnowledgeReason.optional(),
})
export type KnowledgeSource = z.infer<typeof KnowledgeSource>

/** Position in the source text. start and end are positions (UTF-16) in `text.md` read as NFC. */
export const KnowledgeSpot = z.object({
  sourceId: Id,
  start: z.int().min(0),
  end: z.int().min(0),
  /** Page of the PDF (from 1). */
  page: z.int().min(1).optional(),
  /** Row of the CSV (the header is 1). */
  row: z.int().min(1).optional(),
})
export type KnowledgeSpot = z.infer<typeof KnowledgeSpot>

export const KnowledgeAnswerStatus = z.enum(['running', 'done', 'failed', 'canceled'])
export type KnowledgeAnswerStatus = z.infer<typeof KnowledgeAnswerStatus>

/** Why no answer was received. restarted means the app quit while answering. */
export const KnowledgeAnswerError = z.enum(['ai', 'timeout', 'restarted', 'internal'])
export type KnowledgeAnswerError = z.infer<typeof KnowledgeAnswerError>

export const KnowledgeSentence = z.object({
  text: z.string(),
  /** The source passage used as evidence. It has a position if it was found in the source text. */
  quotes: z.array(z.object({ text: z.string(), spot: KnowledgeSpot.optional() })),
  /** Every passage is in the source text. It does not mean that the sentence interprets the passage correctly. */
  checked: z.boolean(),
})
export type KnowledgeSentence = z.infer<typeof KnowledgeSentence>

export const KnowledgeAnswer = z.object({
  id: Id,
  topicId: Id,
  /** Group of follow-up questions. For a new question, the ID of that answer. */
  threadId: Id,
  question: z.string(),
  status: KnowledgeAnswerStatus,
  error: KnowledgeAnswerError.optional(),
  sentences: z.array(KnowledgeSentence),
  /** What was asked but is not in the sources. */
  missing: z.string().optional(),
  /** No answer was found in the sources. */
  notFound: z.boolean(),
  /** Sources sent to AI. */
  sent: z.array(Id),
  createdAt: Time,
  endedAt: Time.optional(),
})
export type KnowledgeAnswer = z.infer<typeof KnowledgeAnswer>

export const KnowledgeAsk = z
  .object({
    topicId: Id,
    question: z.string().trim().min(1).max(KNOWLEDGE_QUESTION_MAX),
    /** The group, when asking a follow-up. */
    threadId: Id.optional(),
  })
  .strict()
export type KnowledgeAsk = z.infer<typeof KnowledgeAsk>

/** Changes the topic's name or whether it is sent to AI. On the phone this works only after opening the admin lock. */
export const KnowledgeTopicPatch = z
  .object({ name: KnowledgeTopicName.optional(), ai: z.boolean().optional() })
  .strict()
  .refine((p) => p.name !== undefined || p.ai !== undefined, 'Nothing to change.')
export type KnowledgeTopicPatch = z.infer<typeof KnowledgeTopicPatch>

export const KnowledgeSourcePatch = z.object({ ai: z.boolean() }).strict()
export type KnowledgeSourcePatch = z.infer<typeof KnowledgeSourcePatch>

/** Adding a source. A file is first uploaded to `/api/v1/files` and then the received ID is sent. */
export const KnowledgeSourceAdd = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('web'), url: KnowledgeUrl }).strict(),
  z.object({ kind: z.literal('file'), file: z.uuid() }).strict(),
  z
    .object({
      kind: z.literal('paste'),
      /** If absent, the first line of the text is used. */
      title: z.string().trim().min(1).max(200).optional(),
      text: z
        .string()
        .max(KNOWLEDGE_PASTE_MAX)
        .refine((t) => t.trim() !== '', 'The text is empty.'),
    })
    .strict(),
])
export type KnowledgeSourceAdd = z.infer<typeof KnowledgeSourceAdd>
/** With duplicate, nothing new was added and the existing source was returned. */
export type KnowledgeSourceAdded = { source: KnowledgeSource; duplicate: boolean }

/** Search on the screen. It does not use AI, and sources that are not sent to AI also appear. */
export const KnowledgeSearch = z.object({ text: z.string().trim().min(1).max(200), topicId: Id.optional() }).strict()
export type KnowledgeSearch = z.infer<typeof KnowledgeSearch>
export type KnowledgeHit = KnowledgeSpot & { topicId: string; text: string }

/** Length limit of text read at once (characters). Anything longer is read in parts. */
export const KNOWLEDGE_TEXT_MAX = 200_000
/** A part of the source text. total is the full length. */
export type KnowledgeText = { text: string; start: number; end: number; total: number }

/** A short-lived address for downloading the original file. */
export type KnowledgeLink = { url: string; expiresAt: number }

/** Location of the knowledge folder. It can only be changed in the Mac window. */
export const KnowledgeFolderPatch = z.object({ dir: z.string().min(1).max(1024) }).strict()
export type KnowledgeFolderPatch = z.infer<typeof KnowledgeFolderPatch>

/** A topic and the counts in it. running is the questions being answered. */
export type KnowledgeTopicView = KnowledgeTopic & { sources: number; reading: number; running: number }
export type KnowledgeSnapshot = {
  /** Whether this app can read and search sources. */
  available: boolean
  revision: number
  topics: KnowledgeTopicView[]
  /** Number of folders missing from the list because they could not be read. */
  broken: number
  /** Location of the knowledge folder. Not sent to the phone. */
  dir?: string
}

/** Notice that something changed. Source text and answers are not carried. The screen reads them when needed. */
export type KnowledgeServerMessage = {
  v: 1
  type: 'knowledge.changed'
  /** A number that goes up by 1 on every change. */
  revision: number
  topics: { id: string; sources: number; reading: number; running: number }[]
}
