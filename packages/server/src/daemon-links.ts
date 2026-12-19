import { EventEmitter } from 'node:events'
import { decodeCode, type DaemonCode } from '@krill/daemon/protocol'
import * as z from 'zod'
import { DaemonConnection } from './daemon-connection.js'
import type { Store } from './store.js'

/** krill 데몬 터미널의 id는 이 글자 뒤에 세션 id를 붙인 것이다. */
export const TERMINAL_PREFIX = 'krill:'
export const isDaemonTerminal = (terminalId: string) => terminalId.startsWith(TERMINAL_PREFIX)

const KIND = 'daemon'
const REQUEST_MS = 10_000
const Link = z.object({ hostId: z.string(), address: z.string(), port: z.number(), token: z.string() })
type Link = z.infer<typeof Link>

export type LinkFailure = 'bad_code' | 'not_tailnet' | 'refused' | 'unreachable'
const MESSAGES: Record<LinkFailure, string> = {
  bad_code: 'krill 데몬 등록 코드가 아니다',
  not_tailnet: '테일넷 주소가 아닌 데몬에는 연결하지 않는다',
  refused: '코드가 맞지 않거나 만료됐다',
  unreachable: 'krill 데몬에 연결할 수 없다',
}

export class LinkRefused extends Error {
  constructor(readonly code: LinkFailure) {
    super(MESSAGES[code])
  }
}

/** 기기마다 krill 데몬을 하나까지 붙인다. 'state'와 'sessions'는 바뀐 기기의 id를 준다. */
export class DaemonLinks extends EventEmitter<{ state: [hostId: string]; sessions: [hostId: string] }> {
  private readonly live = new Map<string, { link: Link; conn: DaemonConnection }>()

  constructor(
    private readonly store: Store,
    private readonly log: (line: string) => void,
  ) {
    super()
  }

  start(): void {
    for (const doc of this.store.listDocs(KIND)) this.track(Link.parse(doc))
  }

  stop(): void {
    for (const { conn } of this.live.values()) conn.stop()
    this.live.clear()
  }

  get(hostId: string): DaemonConnection | undefined {
    return this.live.get(hostId)?.conn
  }

  async link(hostId: string, text: string): Promise<void> {
    const { address, port, secret } = parse(text)
    const res = await call(`http://${address}:${port}/v1/claim`, {
      method: 'POST',
      body: JSON.stringify({ code: secret }),
    })
    if (!res) throw new LinkRefused('unreachable')
    if (!res.ok) throw new LinkRefused('refused')
    const { token } = z.object({ token: z.string() }).parse(await res.json())
    const link: Link = { hostId, address, port, token }
    await this.unlink(hostId)
    this.store.saveDoc(KIND, hostId, link, Date.now())
    this.track(link)
    this.log(`krill 데몬 연결: ${hostId.slice(0, 8)}`)
    this.emit('state', hostId)
  }

  /** 데몬의 토큰도 해제한다. 데몬이 꺼져 있으면 이쪽만 지운다. */
  async unlink(hostId: string): Promise<void> {
    const found = this.live.get(hostId)
    if (!found) return
    const { link, conn } = found
    this.live.delete(hostId)
    this.store.deleteDoc(KIND, hostId)
    conn.stop()
    conn.endStreams()
    this.emit('state', hostId)
    this.emit('sessions', hostId)
    const res = await call(`http://${link.address}:${link.port}/v1/self`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${link.token}` },
    })
    if (!res?.ok) this.log(`krill 데몬의 등록은 남아 있을 수 있다: ${hostId.slice(0, 8)}`)
  }

  private track(link: Link): void {
    const conn = new DaemonConnection({ ...link, log: this.log })
    this.live.set(link.hostId, { link, conn })
    conn.on('state', () => this.emit('state', link.hostId))
    conn.on('sessions', () => this.emit('sessions', link.hostId))
    conn.start()
  }
}

function parse(text: string): DaemonCode {
  let code: DaemonCode
  try {
    code = decodeCode(text)
  } catch {
    throw new LinkRefused('bad_code')
  }
  // 테일넷 밖에서는 토큰과 터미널 내용이 암호화되지 않는다.
  const [a, b] = code.address.split('.').map(Number) as [number, number]
  const tailnet = a === 100 && b >= 64 && b < 128
  if (!tailnet && code.address !== '127.0.0.1') throw new LinkRefused('not_tailnet')
  return code
}

async function call(url: string, init: RequestInit): Promise<Response | undefined> {
  return await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_MS) }).catch(() => undefined)
}
