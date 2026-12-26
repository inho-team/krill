import * as z from 'zod'

// 연결: orca 앱이 없는 서버에 Pitter 서버가 직접 붙는다(설계: pitter-connections).

/** 지금 받는 종류. 묶음이 늘 때마다 더한다. 모르는 값은 오류다. */
export const ConnectionKind = z.enum(['ssh'])
export type ConnectionKind = z.infer<typeof ConnectionKind>

/** 인증 방식. keyboard는 서버가 묻는 말(일회용 코드 등)에 그때마다 답한다. */
export const ConnectionAuth = z.enum(['password', 'key', 'agent', 'keyboard'])
export type ConnectionAuth = z.infer<typeof ConnectionAuth>

const Id = z.string().min(1).max(64)
const Name = z.string().trim().min(1).max(80)
/** 이름이나 IP. 공백과 제어 문자는 받지 않는다. */
const Address = z
  .string()
  .min(1)
  .max(253)
  .regex(/^[^\s\p{Cc}]+$/u, '주소에 공백을 쓸 수 없다.')
const Port = z.int().min(1).max(65535)
const User = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[^\s\p{Cc}]+$/u, '사용자 이름에 공백을 쓸 수 없다.')
const Group = z.string().trim().min(1).max(80)
const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
/** 맥북에 있는 개인 키 파일. 내용은 붙을 때 읽는다. */
const KeyPath = z.string().min(1).max(1024)

/** 비밀값의 길이 한도. 개인 키는 RSA 16384비트도 들어간다. */
const Password = z.string().min(1).max(1024)
const PrivateKey = z
  .string()
  .min(1)
  .max(32 * 1024)

/** 화면에 주는 연결. 비밀값은 없고 저장되어 있는지만 알린다. */
export const Connection = z
  .object({
    id: Id,
    name: Name,
    kind: ConnectionKind,
    host: Address,
    port: Port,
    user: User,
    auth: ConnectionAuth,
    group: Group.optional(),
    color: Color.optional(),
    /** 운영 서버. 탭에 드러내고 폰에서는 잠금을 풀어야 연다. */
    production: z.boolean(),
    /** 거쳐 갈 SSH 연결. */
    via: Id.optional(),
    keyPath: KeyPath.optional(),
    saved: z.object({ password: z.boolean(), privateKey: z.boolean(), passphrase: z.boolean() }).strict(),
    createdAt: z.int().min(0),
  })
  .strict()
export type Connection = z.infer<typeof Connection>

/** 새로 저장할 비밀값. */
export const ConnectionSecrets = z
  .object({ password: Password.optional(), privateKey: PrivateKey.optional(), passphrase: Password.optional() })
  .strict()
export type ConnectionSecrets = z.infer<typeof ConnectionSecrets>

export const ConnectionCreate = z
  .object({
    name: Name,
    kind: ConnectionKind,
    host: Address,
    port: Port.default(22),
    user: User,
    auth: ConnectionAuth,
    group: Group.optional(),
    color: Color.optional(),
    production: z.boolean().default(false),
    via: Id.optional(),
    keyPath: KeyPath.optional(),
    secrets: ConnectionSecrets.optional(),
  })
  .strict()
  .refine((c) => c.auth !== 'key' || c.keyPath !== undefined || c.secrets?.privateKey !== undefined, {
    message: '개인 키 파일의 경로나 내용이 필요하다.',
  })
export type ConnectionCreate = z.infer<typeof ConnectionCreate>

/** 고치기. 없는 칸은 그대로 둔다. null은 지운다. 고친 결과가 맞는지는 서버가 본다. */
export const ConnectionUpdate = z
  .object({
    name: Name.optional(),
    host: Address.optional(),
    port: Port.optional(),
    user: User.optional(),
    auth: ConnectionAuth.optional(),
    group: Group.nullable().optional(),
    color: Color.nullable().optional(),
    production: z.boolean().optional(),
    via: Id.nullable().optional(),
    keyPath: KeyPath.nullable().optional(),
    secrets: z
      .object({
        password: Password.nullable().optional(),
        privateKey: PrivateKey.nullable().optional(),
        passphrase: Password.nullable().optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
export type ConnectionUpdate = z.infer<typeof ConnectionUpdate>

export const ConnectionState = z.enum(['closed', 'connecting', 'open', 'failed'])
export type ConnectionState = z.infer<typeof ConnectionState>

/** 서버의 호스트 키. 지문은 OpenSSH와 같은 `SHA256:…` 꼴이다. */
export const HostKey = z
  .object({ algorithm: z.string().min(1).max(100), fingerprint: z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/) })
  .strict()
export type HostKey = z.infer<typeof HostKey>

/** 붙기 전에 사용자에게 묻는다. changed면 받아 둔 키와 다르다. */
export const HostKeyQuestion = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('first'), connectionId: Id, seen: HostKey }).strict(),
  z.object({ kind: z.literal('changed'), connectionId: Id, seen: HostKey, previous: HostKey }).strict(),
])
export type HostKeyQuestion = z.infer<typeof HostKeyQuestion>

/** 사용자가 본 키를 그대로 돌려준다. 그 사이 키가 또 바뀌었으면 서버가 다시 묻는다. */
export const HostKeyAnswer = z.object({ accept: z.boolean(), seen: HostKey }).strict()
export type HostKeyAnswer = z.infer<typeof HostKeyAnswer>

/** 붙지 못한 이유. 화면이 문구를 고른다. */
export const ConnectionFailure = z.enum([
  /** 사용자 이름, 비밀번호, 키를 서버가 받지 않았다. */
  'auth',
  /** 개인 키를 읽지 못했다(형식, 암호, 파일 없음). */
  'key',
  /** 호스트 키를 아직 받지 않았거나 바뀌었다. */
  'host_key',
  /** 이름을 주소로 바꾸지 못했다. */
  'dns',
  /** 서버가 연결을 거절했다. */
  'refused',
  /** 시간 안에 답이 없다. */
  'timeout',
  /** 연결이 끊겼다. */
  'lost',
  'network',
])
export type ConnectionFailure = z.infer<typeof ConnectionFailure>

/** 열린 SSH 터미널. hostId와 terminalId는 다른 터미널과 같은 메시지(`terminal.attach` 등)에 쓴다. */
export const ConnectionTerminal = z
  .object({ connectionId: Id, hostId: z.string(), terminalId: z.string(), openedAt: z.int().min(0) })
  .strict()
export type ConnectionTerminal = z.infer<typeof ConnectionTerminal>

export const ConnectionsSnapshot = z
  .object({ connections: z.array(Connection), terminals: z.array(ConnectionTerminal) })
  .strict()
export type ConnectionsSnapshot = z.infer<typeof ConnectionsSnapshot>

/** 터미널을 연다. 크기는 처음 그릴 화면의 크기다. */
export const ConnectionOpen = z.object({ cols: z.int().min(2).max(1000), rows: z.int().min(2).max(1000) }).strict()
export type ConnectionOpen = z.infer<typeof ConnectionOpen>

/** 붙는 중에 묻는 말. password와 passphrase는 저장해 둔 값이 없을 때, server는 서버가 물을 때다. */
export const ConnectionPrompt = z
  .object({
    /** 답할 때 돌려준다. */
    attempt: z.string(),
    /** 묻는 연결. 거쳐 가는 연결일 수 있다. */
    connectionId: Id,
    kind: z.enum(['password', 'passphrase', 'server']),
    /** echo가 false면 가리고 받는다. server가 아니면 글은 비어 있고 화면이 문구를 고른다. */
    prompts: z.array(z.object({ prompt: z.string(), echo: z.boolean() }).strict()),
  })
  .strict()
export type ConnectionPrompt = z.infer<typeof ConnectionPrompt>

/** 묻는 말의 답. 값은 저장하지 않는다. null이면 그만둔다. */
export const ConnectionAnswer = z
  .object({ attempt: z.string().min(1).max(64), answers: z.array(z.string().max(1024)).max(20).nullable() })
  .strict()
export type ConnectionAnswer = z.infer<typeof ConnectionAnswer>

/** 열기와 답하기의 결과. */
export const ConnectionResult = z.discriminatedUnion('state', [
  z.object({ state: z.literal('opened'), terminal: ConnectionTerminal }).strict(),
  /** 파일용 연결이 열렸다. home은 처음 보일 폴더다. */
  z.object({ state: z.literal('files'), connectionId: Id, home: z.string() }).strict(),
  z.object({ state: z.literal('host_key'), question: HostKeyQuestion }).strict(),
  z.object({ state: z.literal('prompt'), prompt: ConnectionPrompt }).strict(),
  z.object({ state: z.literal('failed'), connectionId: Id, failure: ConnectionFailure, message: z.string() }).strict(),
  z.object({ state: z.literal('canceled') }).strict(),
])
export type ConnectionResult = z.infer<typeof ConnectionResult>

/** 연결 목록이나 열린 터미널이 바뀌었다. 무엇이 있는지는 화면이 다시 읽는다(운영 터미널은 폰에 감춘다). */
export type ConnectionServerMessage =
  | { v: 1; type: 'connections.changed' }
  /** 전송 목록이나 진행이 바뀌었다. 폰은 잠금을 풀어야 읽으므로 내용은 싣지 않는다. */
  | { v: 1; type: 'transfers.changed' }
