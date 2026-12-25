import * as z from 'zod'

// 저장한 서버의 파일(SFTP). 화면은 프로토콜이 무엇인지 모른다(설계: pitter-connections 5.3절).

/** 서버의 절대 경로. */
export const RemotePath = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^\/[^\0]*$/, '/로 시작하는 경로가 필요하다.')
export type RemotePath = z.infer<typeof RemotePath>

/** 이 컴퓨터의 절대 경로. 모양은 운영체제마다 달라 서버가 본다. */
const LocalPath = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[^\0]+$/)

export const FileKind = z.enum(['file', 'dir', 'link', 'other'])
export type FileKind = z.infer<typeof FileKind>

export const RemoteEntry = z
  .object({
    name: z.string().min(1),
    kind: FileKind,
    size: z.int().min(0),
    /** 밀리초. SFTP는 초 단위다. */
    modifiedAt: z.int().min(0),
    /** 권한 비트(0o7777). 이 컴퓨터가 Windows면 없다. */
    mode: z.int().min(0).max(0o7777).optional(),
    /** 링크가 가리키는 것. 없으면 끊긴 링크다. */
    target: z.enum(['file', 'dir', 'other']).optional(),
  })
  .strict()
export type RemoteEntry = z.infer<typeof RemoteEntry>

/** 폴더 하나. path는 링크를 푼 실제 자리다. */
export const FolderListing = z
  .object({ path: z.string(), parent: z.string().optional(), entries: z.array(RemoteEntry) })
  .strict()
export type FolderListing = z.infer<typeof FolderListing>

/** 파일 일이 안 된 까닭. 화면이 문구를 고른다. */
export const FileFailure = z.enum([
  /** 파일용 연결이 없다. 화면이 다시 연다. */
  'closed',
  'not_found',
  'denied',
  /** 같은 이름이 이미 있다. */
  'exists',
  /** 글 파일이 아니거나 UTF-8이 아니다. */
  'not_text',
  'too_large',
  /** 이름을 이 컴퓨터나 서버가 받지 않는다. */
  'name',
  /** 옮기는 동안 원본이 바뀌었다. */
  'source_changed',
  /** 연결이 끊겼다. */
  'lost',
  /** 디스크가 가득 찼다. */
  'full',
  'failed',
])
export type FileFailure = z.infer<typeof FileFailure>
export type FileError = { code: 'file_failed'; failure: FileFailure; message: string }

/** 여는 글 파일의 한도. */
export const REMOTE_TEXT_BYTES = 2 * 1024 * 1024

export const RemoteText = z
  .object({
    /** 링크를 푼 실제 자리. 저장도 여기에 한다. */
    path: RemotePath,
    text: z.string(),
    /** 연 내용의 표시. 저장할 때 돌려주면 그 사이 바뀌었는지 본다. */
    hash: z.string().regex(/^[0-9a-f]{64}$/),
    modifiedAt: z.int().min(0),
  })
  .strict()
export type RemoteText = z.infer<typeof RemoteText>

export const RemoteTextSave = z
  .object({
    path: RemotePath,
    text: z.string().max(REMOTE_TEXT_BYTES),
    base: RemoteText.shape.hash,
    /** 바꿔치기를 못 하는 파일에 그대로 덮어쓰는 것을 사용자가 받아들였다. */
    inPlace: z.boolean().optional(),
  })
  .strict()
export type RemoteTextSave = z.infer<typeof RemoteTextSave>

export const RemoteTextSaved = z.discriminatedUnion('state', [
  z.object({ state: z.literal('saved'), file: RemoteText }).strict(),
  /** 연 뒤로 서버의 파일이 바뀌었다. 저장하지 않았다. */
  z.object({ state: z.literal('changed'), current: RemoteText }).strict(),
  /** 쓰다가 끊기면 파일이 잘릴 수 있다. 저장하지 않았고, 사용자가 받아들이면 inPlace로 다시 보낸다. */
  z.object({ state: z.literal('confirm_in_place') }).strict(),
])
export type RemoteTextSaved = z.infer<typeof RemoteTextSaved>

const Paths = z.array(RemotePath).min(1).max(1000)

export const RemoteFolderCreate = z.object({ path: RemotePath }).strict()
export const RemoteRename = z.object({ from: RemotePath, to: RemotePath }).strict()
export const RemoteChmod = z.object({ path: RemotePath, mode: z.int().min(0).max(0o7777) }).strict()

/** 지우기 전에 센 것. */
export const RemoveCount = z
  .object({
    files: z.int().min(0),
    folders: z.int().min(0),
    links: z.int().min(0),
    bytes: z.int().min(0),
    /** 너무 많아 세다가 멈췄다. */
    more: z.boolean(),
    /** 운영 연결의 폴더. 이 이름을 적어야 지운다. */
    confirm: z.string().optional(),
  })
  .strict()
export type RemoveCount = z.infer<typeof RemoveCount>
export const RemoteRemoveCheck = z.object({ paths: Paths }).strict()
export const RemoteRemove = z.object({ paths: Paths, confirm: z.string().max(1024).optional() }).strict()

// 전송

/** up은 이 컴퓨터에서 서버로, down은 서버에서 이 컴퓨터로. */
export const TransferDirection = z.enum(['up', 'down'])
export type TransferDirection = z.infer<typeof TransferDirection>

/** 같은 이름이 있을 때. */
export const OnConflict = z.enum(['overwrite', 'skip', 'rename'])
export type OnConflict = z.infer<typeof OnConflict>

export const TransferCheck = z
  .object({
    connectionId: z.string().min(1).max(64),
    direction: TransferDirection,
    /** 옮길 파일과 폴더의 절대 경로. */
    from: z.array(LocalPath).min(1).max(1000),
    /** 넣을 폴더. */
    to: LocalPath,
  })
  .strict()
export type TransferCheck = z.infer<typeof TransferCheck>

/** 시작하기 전에 센 것. 겹치는 이름이 있으면 화면이 한 번에 묻는다. */
export const TransferPlan = z
  .object({
    files: z.int().min(0),
    folders: z.int().min(0),
    bytes: z.int().min(0),
    /** 건너뛰는 링크와 특수 파일. */
    skipped: z.int().min(0),
    conflicts: z.int().min(0),
    /** 겹치는 것(넣을 폴더에서의 자리). 앞의 200개만 준다. blocked는 파일과 폴더가 서로 달라 덮어쓰지 못한다. */
    names: z.array(z.object({ path: z.string(), blocked: z.boolean() }).strict()),
  })
  .strict()
export type TransferPlan = z.infer<typeof TransferPlan>

export const TransferCreate = TransferCheck.extend({
  /** 없으면 겹치는 이름이 있을 때 시작하지 않는다. */
  onConflict: OnConflict.optional(),
  /** 하나씩 고른 것(넣을 폴더에서의 자리 → 할 일). onConflict보다 먼저 본다. */
  each: z.record(z.string(), OnConflict).optional(),
}).strict()
export type TransferCreate = z.infer<typeof TransferCreate>

export const TransferState = z.enum(['waiting', 'running', 'paused', 'failed', 'done'])
export type TransferState = z.infer<typeof TransferState>

export const Transfer = z
  .object({
    id: z.string(),
    connectionId: z.string(),
    direction: TransferDirection,
    /** 첫 항목의 이름. 여러 개면 items로 수를 알린다. */
    name: z.string(),
    items: z.int().min(1),
    to: z.string(),
    state: TransferState,
    files: z.object({ done: z.int().min(0), total: z.int().min(0) }).strict(),
    bytes: z.object({ done: z.int().min(0), total: z.int().min(0) }).strict(),
    skipped: z.int().min(0),
    /** 지금 옮기는 파일(넣을 폴더에서의 자리). */
    current: z.string().optional(),
    failure: FileFailure.optional(),
    createdAt: z.int().min(0),
  })
  .strict()
export type Transfer = z.infer<typeof Transfer>

/** restart는 바뀐 원본을 처음부터 다시 옮긴다. */
export const TransferAction = z.object({ action: z.enum(['pause', 'resume', 'restart']) }).strict()
export type TransferAction = z.infer<typeof TransferAction>

/** 취소의 결과. leftover는 연결이 없어 지우지 못한, 덜 올라간 임시 파일이다. */
export type TransferCanceled = { ok: true; leftover?: string }
