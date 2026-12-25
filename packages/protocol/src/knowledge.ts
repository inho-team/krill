import * as z from 'zod'

// 지식: 주제마다 자료를 모으고, 원문 자리가 붙은 답을 받는다(설계: pitter-wiki).

/** 파일 하나의 크기 한도. */
export const KNOWLEDGE_FILE_MAX = 50 * 1024 * 1024
/** 질문 하나의 길이 한도(글자). */
export const KNOWLEDGE_QUESTION_MAX = 4000
/** 붙여 넣는 글의 길이 한도(글자). 더 긴 글은 파일로 넣는다. */
export const KNOWLEDGE_PASTE_MAX = 1_000_000

/** 주제와 자료, 답의 ID. 폴더 이름으로도 쓰므로 글자와 숫자만 받는다. */
const Id = z.string().regex(/^[a-z0-9]{8,32}$/, 'ID가 올바르지 않다.')
const Time = z.int().min(0)

/** 주제 이름은 지식 폴더 안의 폴더 이름이 된다. 폴더를 벗어나거나 숨는 이름은 받지 않는다. */
export const KnowledgeTopicName = z
  .string()
  .normalize('NFC')
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^/\\:\p{Cc}]+$/u, '이름에 /, \\, :와 제어 문자를 쓸 수 없다.')
  .regex(/^[^.]/, '이름은 점으로 시작할 수 없다.')
  .regex(/[^.]$/, '이름은 점으로 끝날 수 없다.')

/** dev: 개발 지식, study: 공부 자료, work: 업무 지식. */
export const KnowledgeTopicKind = z.enum(['dev', 'study', 'work'])
export type KnowledgeTopicKind = z.infer<typeof KnowledgeTopicKind>

export const KnowledgeTopic = z.object({
  id: Id,
  name: KnowledgeTopicName,
  kind: KnowledgeTopicKind,
  /** 이 주제의 자료를 AI에 보내도 되는가. */
  ai: z.boolean(),
  createdAt: Time,
})
export type KnowledgeTopic = z.infer<typeof KnowledgeTopic>

export const KnowledgeTopicCreate = z.object({ name: KnowledgeTopicName, kind: KnowledgeTopicKind }).strict()
export type KnowledgeTopicCreate = z.infer<typeof KnowledgeTopicCreate>

/** 업무 지식은 AI에 보내지 않는 채로 시작한다. 회사 규정을 확인한 사용자가 켠다. */
export const knowledgeStartsWithAi = (kind: KnowledgeTopicKind) => kind !== 'work'

export const KnowledgeSourceKind = z.enum(['text', 'csv', 'pdf', 'web'])
export type KnowledgeSourceKind = z.infer<typeof KnowledgeSourceKind>

export const KnowledgeSourceStatus = z.enum(['reading', 'ready', 'unreadable'])
export type KnowledgeSourceStatus = z.infer<typeof KnowledgeSourceStatus>

/** 글을 읽지 못한 이유. blocked는 이 컴퓨터나 내부망을 가리키는 주소다. */
export const KnowledgeReason = z.enum(['no_text', 'locked', 'broken', 'too_big', 'blocked', 'timeout', 'network'])
export type KnowledgeReason = z.infer<typeof KnowledgeReason>

export const KnowledgeUrl = z
  .string()
  .trim()
  .max(2048)
  .regex(/^https?:\/\/[^\s\p{Cc}]+$/iu, 'http나 https 주소가 아니다.')

export const KnowledgeSource = z.object({
  id: Id,
  topicId: Id,
  kind: KnowledgeSourceKind,
  title: z.string().min(1).max(200),
  /** 웹 글의 주소. */
  url: KnowledgeUrl.optional(),
  /** 받은 때. */
  addedAt: Time,
  /** 내용의 SHA-256. 웹 글은 꺼낸 본문으로 정하므로 다 읽은 뒤에 생긴다. */
  hash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  /** 이 자료를 AI에 보내도 되는가. 주제의 `ai`도 켜져 있어야 보낸다. */
  ai: z.boolean(),
  /** 같은 주소의 앞 판. 검색과 묻기는 새 판만 쓴다. */
  replaces: Id.optional(),
  /** 받은 그대로 둔 파일의 이름. 웹 글은 받기 전에는 없다. */
  original: z
    .string()
    .regex(/^original\.[a-z0-9]{1,8}$/)
    .optional(),
  status: KnowledgeSourceStatus,
  reason: KnowledgeReason.optional(),
})
export type KnowledgeSource = z.infer<typeof KnowledgeSource>

/** 원문 자리. start와 end는 `text.md`를 NFC로 읽은 글에서의 위치(UTF-16)다. */
export const KnowledgeSpot = z.object({
  sourceId: Id,
  start: z.int().min(0),
  end: z.int().min(0),
  /** PDF의 쪽(1부터). */
  page: z.int().min(1).optional(),
  /** CSV의 행(머리글이 1). */
  row: z.int().min(1).optional(),
})
export type KnowledgeSpot = z.infer<typeof KnowledgeSpot>

export const KnowledgeAnswerStatus = z.enum(['running', 'done', 'failed', 'canceled'])
export type KnowledgeAnswerStatus = z.infer<typeof KnowledgeAnswerStatus>

/** 답을 받지 못한 이유. restarted는 답하는 동안 앱이 꺼진 것이다. */
export const KnowledgeAnswerError = z.enum(['ai', 'timeout', 'restarted', 'internal'])
export type KnowledgeAnswerError = z.infer<typeof KnowledgeAnswerError>

export const KnowledgeSentence = z.object({
  text: z.string(),
  /** 근거로 쓴 원문 구절. 원문에서 찾았으면 자리가 있다. */
  quotes: z.array(z.object({ text: z.string(), spot: KnowledgeSpot.optional() })),
  /** 모든 구절이 원문에 있다. 문장이 구절을 옳게 해석했다는 뜻은 아니다. */
  checked: z.boolean(),
})
export type KnowledgeSentence = z.infer<typeof KnowledgeSentence>

export const KnowledgeAnswer = z.object({
  id: Id,
  topicId: Id,
  /** 이어서 묻는 묶음. 새로 물으면 그 답의 ID다. */
  threadId: Id,
  question: z.string(),
  status: KnowledgeAnswerStatus,
  error: KnowledgeAnswerError.optional(),
  sentences: z.array(KnowledgeSentence),
  /** 물었지만 자료에 없는 것. */
  missing: z.string().optional(),
  /** 자료에서 답을 찾지 못했다. */
  notFound: z.boolean(),
  /** AI에 보낸 자료. */
  sent: z.array(Id),
  createdAt: Time,
  endedAt: Time.optional(),
})
export type KnowledgeAnswer = z.infer<typeof KnowledgeAnswer>

export const KnowledgeAsk = z
  .object({
    topicId: Id,
    question: z.string().trim().min(1).max(KNOWLEDGE_QUESTION_MAX),
    /** 이어서 물을 때의 묶음. */
    threadId: Id.optional(),
  })
  .strict()
export type KnowledgeAsk = z.infer<typeof KnowledgeAsk>

/** 주제의 이름이나 AI 전송을 바꾼다. 폰에서는 관리 잠금을 푼 뒤에만 한다. */
export const KnowledgeTopicPatch = z
  .object({ name: KnowledgeTopicName.optional(), ai: z.boolean().optional() })
  .strict()
  .refine((p) => p.name !== undefined || p.ai !== undefined, '바꿀 것이 없다.')
export type KnowledgeTopicPatch = z.infer<typeof KnowledgeTopicPatch>

export const KnowledgeSourcePatch = z.object({ ai: z.boolean() }).strict()
export type KnowledgeSourcePatch = z.infer<typeof KnowledgeSourcePatch>

/** 자료 넣기. 파일은 먼저 `/api/v1/files`에 올리고 받은 ID를 보낸다. */
export const KnowledgeSourceAdd = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('web'), url: KnowledgeUrl }).strict(),
  z.object({ kind: z.literal('file'), file: z.uuid() }).strict(),
  z
    .object({
      kind: z.literal('paste'),
      /** 없으면 글의 첫 줄을 쓴다. */
      title: z.string().trim().min(1).max(200).optional(),
      text: z
        .string()
        .max(KNOWLEDGE_PASTE_MAX)
        .refine((t) => t.trim() !== '', '글이 비어 있다.'),
    })
    .strict(),
])
export type KnowledgeSourceAdd = z.infer<typeof KnowledgeSourceAdd>
/** duplicate면 새로 넣지 않고 있던 자료를 돌려준 것이다. */
export type KnowledgeSourceAdded = { source: KnowledgeSource; duplicate: boolean }

/** 화면 검색. AI를 쓰지 않으며 AI에 보내지 않는 자료도 나온다. */
export const KnowledgeSearch = z.object({ text: z.string().trim().min(1).max(200), topicId: Id.optional() }).strict()
export type KnowledgeSearch = z.infer<typeof KnowledgeSearch>
export type KnowledgeHit = KnowledgeSpot & { topicId: string; text: string }

/** 한 번에 읽는 글의 길이 한도(글자). 넘으면 나누어 읽는다. */
export const KNOWLEDGE_TEXT_MAX = 200_000
/** 원문의 일부. total은 전체 길이다. */
export type KnowledgeText = { text: string; start: number; end: number; total: number }

/** 원본 파일을 내려받는 잠깐 쓰는 주소. */
export type KnowledgeLink = { url: string; expiresAt: number }

/** 지식 폴더의 위치. 맥 창에서만 바꾼다. */
export const KnowledgeFolderPatch = z.object({ dir: z.string().min(1).max(1024) }).strict()
export type KnowledgeFolderPatch = z.infer<typeof KnowledgeFolderPatch>

/** 주제와 그 안의 개수. running은 답하는 중인 질문이다. */
export type KnowledgeTopicView = KnowledgeTopic & { sources: number; reading: number; running: number }
export type KnowledgeSnapshot = {
  /** 이 앱이 자료를 읽고 찾을 수 있는가. */
  available: boolean
  revision: number
  topics: KnowledgeTopicView[]
  /** 읽지 못해 목록에 없는 폴더의 수. */
  broken: number
  /** 지식 폴더의 위치. 폰에는 보내지 않는다. */
  dir?: string
}

/** 바뀌었다는 알림. 자료의 글과 답은 싣지 않는다. 화면이 필요할 때 읽는다. */
export type KnowledgeServerMessage = {
  v: 1
  type: 'knowledge.changed'
  /** 바뀔 때마다 1씩 느는 번호. */
  revision: number
  topics: { id: string; sources: number; reading: number; running: number }[]
}
