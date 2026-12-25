import type {
  Connection,
  ConnectionAuth,
  ConnectionCreate,
  ConnectionSecrets,
  ConnectionUpdate,
} from '@pitter/protocol'

/** 만들기·고치기 창의 칸. 저장해 둔 비밀값은 서버가 주지 않으므로 언제나 빈칸에서 시작한다. */
export type Draft = {
  name: string
  host: string
  port: string
  user: string
  auth: ConnectionAuth
  group: string
  color: string | undefined
  production: boolean
  via: string
  /** 개인 키를 파일 경로로 줄지, 내용을 붙여 넣을지. */
  keyFrom: 'file' | 'text'
  keyPath: string
  privateKey: string
  password: string
  passphrase: string
  /** 저장해 둔 비밀번호나 암호를 지운다. */
  forget: boolean
}

export const draftOf = (c?: Connection): Draft => ({
  name: c?.name ?? '',
  host: c?.host ?? '',
  port: String(c?.port ?? 22),
  user: c?.user ?? '',
  auth: c?.auth ?? 'password',
  group: c?.group ?? '',
  color: c?.color,
  production: c?.production ?? false,
  via: c?.via ?? '',
  keyFrom: c?.saved.privateKey && !c.keyPath ? 'text' : 'file',
  keyPath: c?.keyPath ?? '',
  privateKey: '',
  password: '',
  passphrase: '',
  forget: false,
})

const portOf = (d: Draft) => (/^\d+$/.test(d.port.trim()) ? Number(d.port) : NaN)
const word = (s: string) => /^\S+$/.test(s.trim())

/** 저장할 수 있는가. 서버도 다시 본다. */
export function canSave(d: Draft, before?: Connection): boolean {
  const port = portOf(d)
  if (!d.name.trim() || !word(d.host) || !word(d.user) || !(port >= 1 && port <= 65535)) return false
  if (d.auth !== 'key') return true
  return d.keyFrom === 'file' ? !!d.keyPath.trim() : !!d.privateKey.trim() || before?.saved.privateKey === true
}

/** 새로 적은 비밀값. 지금 쓰는 인증 방식의 것만 보낸다. */
const typed = (d: Draft): ConnectionSecrets => ({
  ...(d.auth === 'password' && d.password ? { password: d.password } : {}),
  // 줄바꿈으로 끝나지 않는 키를 받지 않는 해석기가 있다.
  ...(d.auth === 'key' && d.keyFrom === 'text' && d.privateKey.trim()
    ? { privateKey: d.privateKey.trim() + '\n' }
    : {}),
  ...(d.auth === 'key' && d.passphrase ? { passphrase: d.passphrase } : {}),
})

const plain = (d: Draft) => ({
  name: d.name.trim(),
  host: d.host.trim(),
  port: portOf(d),
  user: d.user.trim(),
  auth: d.auth,
  production: d.production,
})
const keyPathOf = (d: Draft) => (d.auth === 'key' && d.keyFrom === 'file' ? d.keyPath.trim() : '')

export function createOf(d: Draft): ConnectionCreate {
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

/** 쓰지 않게 된 비밀값은 지운다. 적지 않은 칸은 저장된 값을 그대로 둔다. */
export function updateOf(d: Draft, before: Connection): ConnectionUpdate {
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
