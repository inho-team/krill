import type { Connection, ConnectionAuth, ConnectionCreate, ConnectionSecrets, ConnectionUpdate } from './connection.js'

/** Tab colors in orca. The color of a connection is chosen from these too. */
export const TAB_COLORS = [
  ['blue', '#3b82f6'],
  ['purple', '#a855f7'],
  ['pink', '#ec4899'],
  ['red', '#ef4444'],
  ['orange', '#f97316'],
  ['yellow', '#eab308'],
  ['green', '#22c55e'],
  ['teal', '#14b8a6'],
  ['gray', '#9ca3af'],
] as const

/** Fields of the create and edit connection dialog (shared by the computer and the phone). The server does not give out saved secrets, so they always start empty. */
export type ConnectionDraft = {
  name: string
  host: string
  port: string
  user: string
  auth: ConnectionAuth
  group: string
  color: string | undefined
  production: boolean
  via: string
  /** Whether to give the private key as a file path or paste its contents. */
  keyFrom: 'file' | 'text'
  keyPath: string
  privateKey: string
  password: string
  passphrase: string
  /** Deletes the saved password or passphrase. */
  forget: boolean
}

const EMPTY: ConnectionDraft = {
  name: '',
  host: '',
  port: '22',
  user: '',
  auth: 'password',
  group: '',
  color: undefined,
  production: false,
  via: '',
  keyFrom: 'file',
  keyPath: '',
  privateKey: '',
  password: '',
  passphrase: '',
  forget: false,
}

export const connectionDraftOf = (c?: Connection): ConnectionDraft =>
  c
    ? {
        ...EMPTY,
        name: c.name,
        host: c.host,
        port: String(c.port),
        user: c.user,
        auth: c.auth,
        group: c.group ?? '',
        color: c.color,
        production: c.production,
        via: c.via ?? '',
        keyFrom: c.saved.privateKey && !c.keyPath ? 'text' : 'file',
        keyPath: c.keyPath ?? '',
      }
    : { ...EMPTY }

const portOf = (d: ConnectionDraft) => (/^\d+$/.test(d.port.trim()) ? Number(d.port) : NaN)
const word = (s: string) => /^\S+$/.test(s.trim())

/** Whether it can be saved. The server checks again. */
export function canSaveConnection(d: ConnectionDraft, before?: Connection): boolean {
  const port = portOf(d)
  if (!d.name.trim() || !word(d.host) || !word(d.user) || !(port >= 1 && port <= 65535)) return false
  if (d.auth !== 'key') return true
  return d.keyFrom === 'file' ? !!d.keyPath.trim() : !!d.privateKey.trim() || before?.saved.privateKey === true
}

/** Newly typed secrets. Only those of the authentication method in use are sent. */
const typed = (d: ConnectionDraft): ConnectionSecrets => ({
  ...(d.auth === 'password' && d.password ? { password: d.password } : {}),
  // Some parsers do not accept a key that does not end with a line break.
  ...(d.auth === 'key' && d.keyFrom === 'text' && d.privateKey.trim()
    ? { privateKey: d.privateKey.trim() + '\n' }
    : {}),
  ...(d.auth === 'key' && d.passphrase ? { passphrase: d.passphrase } : {}),
})

const plain = (d: ConnectionDraft) => ({
  name: d.name.trim(),
  host: d.host.trim(),
  port: portOf(d),
  user: d.user.trim(),
  auth: d.auth,
  production: d.production,
})
const keyPathOf = (d: ConnectionDraft) => (d.auth === 'key' && d.keyFrom === 'file' ? d.keyPath.trim() : '')

export function connectionCreateOf(d: ConnectionDraft): ConnectionCreate {
  const secrets = typed(d)
  const [group, keyPath] = [d.group.trim(), keyPathOf(d)]
  return {
    ...plain(d),
    kind: 'ssh',
    ...(group ? { group } : {}),
    ...(d.color ? { color: d.color } : {}),
    ...(d.via ? { via: d.via } : {}),
    ...(keyPath ? { keyPath } : {}),
    ...(Object.keys(secrets).length ? { secrets } : {}),
  }
}

/** Secrets no longer used are deleted. Fields left empty keep the saved value. */
export function connectionUpdateOf(d: ConnectionDraft, before: Connection): ConnectionUpdate {
  const { saved } = before
  const secrets: ConnectionUpdate['secrets'] = {
    ...(saved.password && (d.auth !== 'password' || d.forget) ? { password: null } : {}),
    ...(saved.privateKey && (d.auth !== 'key' || d.keyFrom === 'file') ? { privateKey: null } : {}),
    ...(saved.passphrase && (d.auth !== 'key' || d.forget) ? { passphrase: null } : {}),
    ...typed(d),
  }
  return {
    ...plain(d),
    group: d.group.trim() || null,
    color: d.color ?? null,
    via: d.via || null,
    keyPath: keyPathOf(d) || null,
    ...(Object.keys(secrets).length ? { secrets } : {}),
  }
}
