import * as z from 'zod'

// Connections: the Pitter server attaches directly to servers without the orca app (design: pitter-connections).

/** Kinds accepted now. More are added with each bundle. An unknown value is an error. */
export const ConnectionKind = z.enum(['ssh'])
export type ConnectionKind = z.infer<typeof ConnectionKind>

/** Authentication methods. keyboard answers what the server asks (one-time codes and so on) each time. */
export const ConnectionAuth = z.enum(['password', 'key', 'agent', 'keyboard'])
export type ConnectionAuth = z.infer<typeof ConnectionAuth>

const Id = z.string().min(1).max(64)
const Name = z.string().trim().min(1).max(80)
/** A name or an IP. Whitespace and control characters are not accepted. */
const Address = z
  .string()
  .min(1)
  .max(253)
  .regex(/^[^\s\p{Cc}]+$/u, 'The address cannot contain spaces.')
const Port = z.int().min(1).max(65535)
const User = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[^\s\p{Cc}]+$/u, 'The user name cannot contain spaces.')
const Group = z.string().trim().min(1).max(80)
const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
/** A private key file on the local Mac. Its contents are read when connecting. */
const KeyPath = z.string().min(1).max(1024)

/** Length limits for secrets. An RSA 16384-bit private key fits too. */
const Password = z.string().min(1).max(1024)
const PrivateKey = z
  .string()
  .min(1)
  .max(32 * 1024)

/** A connection as given to the screen. It has no secrets, only whether they are saved. */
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
    /** A production server. It is marked on the tab, and on the phone it opens only after unlocking. */
    production: z.boolean(),
    /** SSH connection to go through. */
    via: Id.optional(),
    keyPath: KeyPath.optional(),
    saved: z.object({ password: z.boolean(), privateKey: z.boolean(), passphrase: z.boolean() }).strict(),
    createdAt: z.int().min(0),
  })
  .strict()
export type Connection = z.infer<typeof Connection>

/** Secrets to save. */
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
    message: 'The path or the contents of a private key file are required.',
  })
export type ConnectionCreate = z.infer<typeof ConnectionCreate>

/** An edit. Missing fields stay as they are. null deletes. The server checks whether the edited result is valid. */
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

/** The server's host key. The fingerprint has the same `SHA256:…` form as in OpenSSH. */
export const HostKey = z
  .object({ algorithm: z.string().min(1).max(100), fingerprint: z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/) })
  .strict()
export type HostKey = z.infer<typeof HostKey>

/** Asked of the user before connecting. With changed, it differs from the accepted key. */
export const HostKeyQuestion = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('first'), connectionId: Id, seen: HostKey }).strict(),
  z.object({ kind: z.literal('changed'), connectionId: Id, seen: HostKey, previous: HostKey }).strict(),
])
export type HostKeyQuestion = z.infer<typeof HostKeyQuestion>

/** Returns the key the user saw as is. If the key changed again in the meantime, the server asks again. */
export const HostKeyAnswer = z.object({ accept: z.boolean(), seen: HostKey }).strict()
export type HostKeyAnswer = z.infer<typeof HostKeyAnswer>

/** Why it could not connect. The screen picks the wording. */
export const ConnectionFailure = z.enum([
  /** The server did not accept the user name, password or key. */
  'auth',
  /** The private key could not be read (format, passphrase or missing file). */
  'key',
  /** The host key has not been accepted yet or has changed. */
  'host_key',
  /** The name could not be resolved to an address. */
  'dns',
  /** The server refused the connection. */
  'refused',
  /** No answer in time. */
  'timeout',
  /** The connection was lost. */
  'lost',
  'network',
])
export type ConnectionFailure = z.infer<typeof ConnectionFailure>

/** An open SSH terminal. hostId and terminalId are used in the same messages as other terminals (`terminal.attach` and so on). */
export const ConnectionTerminal = z
  .object({ connectionId: Id, hostId: z.string(), terminalId: z.string(), openedAt: z.int().min(0) })
  .strict()
export type ConnectionTerminal = z.infer<typeof ConnectionTerminal>

export const ConnectionsSnapshot = z
  .object({ connections: z.array(Connection), terminals: z.array(ConnectionTerminal) })
  .strict()
export type ConnectionsSnapshot = z.infer<typeof ConnectionsSnapshot>

/** Opens a terminal. The size is that of the screen to draw first. */
export const ConnectionOpen = z.object({ cols: z.int().min(2).max(1000), rows: z.int().min(2).max(1000) }).strict()
export type ConnectionOpen = z.infer<typeof ConnectionOpen>

/** A question asked while connecting. password and passphrase are for when no value is saved, and server is for when the server asks. */
export const ConnectionPrompt = z
  .object({
    /** Returned with the answer. */
    attempt: z.string(),
    /** The connection that is asking. It may be the one being passed through. */
    connectionId: Id,
    kind: z.enum(['password', 'passphrase', 'server']),
    /** With echo false, the input is hidden. Unless it is server, the text is empty and the screen picks the wording. */
    prompts: z.array(z.object({ prompt: z.string(), echo: z.boolean() }).strict()),
  })
  .strict()
export type ConnectionPrompt = z.infer<typeof ConnectionPrompt>

/** Answer to a question. The value is not saved. null gives up. */
export const ConnectionAnswer = z
  .object({ attempt: z.string().min(1).max(64), answers: z.array(z.string().max(1024)).max(20).nullable() })
  .strict()
export type ConnectionAnswer = z.infer<typeof ConnectionAnswer>

/** Result of opening and answering. */
export const ConnectionResult = z.discriminatedUnion('state', [
  z.object({ state: z.literal('opened'), terminal: ConnectionTerminal }).strict(),
  /** A connection for files opened. home is the folder to show first. */
  z.object({ state: z.literal('files'), connectionId: Id, home: z.string() }).strict(),
  z.object({ state: z.literal('host_key'), question: HostKeyQuestion }).strict(),
  z.object({ state: z.literal('prompt'), prompt: ConnectionPrompt }).strict(),
  z.object({ state: z.literal('failed'), connectionId: Id, failure: ConnectionFailure, message: z.string() }).strict(),
  z.object({ state: z.literal('canceled') }).strict(),
])
export type ConnectionResult = z.infer<typeof ConnectionResult>

/** The list of connections or open terminals changed. The screen reads again what is there (production terminals are hidden from the phone). */
export type ConnectionServerMessage =
  | { v: 1; type: 'connections.changed' }
  /** The list of transfers or their progress changed. The phone can only read it after unlocking, so the contents are not carried. */
  | { v: 1; type: 'transfers.changed' }
