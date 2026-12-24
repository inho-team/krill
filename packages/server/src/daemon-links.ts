import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { appId, buildOf, decodeCode, type DaemonCode } from '@pitter/daemon/protocol'
import type { HostSummary } from '@pitter/protocol'
import WebSocket from 'ws'
import * as z from 'zod'
import { DaemonConnection } from './daemon-connection.js'
import type { Store } from './store.js'

/** krill 데몬 터미널의 id는 이 글자 뒤에 세션 id를 붙인 것이다. */
export const TERMINAL_PREFIX = 'krill:'
export const isDaemonTerminal = (terminalId: string) => terminalId.startsWith(TERMINAL_PREFIX)

const KIND = 'daemon'
const REQUEST_MS = 10_000
/** 데몬 파일(약 0.7MB)을 느린 망으로 보내는 시간 */
const UPLOAD_MS = 120_000
/** 새 데몬이 켜지거나, 켜지지 않아 앞 버전으로 돌아올 때까지 */
const SWITCH_MS = 60_000
/** 새 버전이 붙자마자 죽는지 이만큼 지켜본다. */
const SETTLE_MS = 2000
const Link = z.object({
  hostId: z.string(),
  address: z.string(),
  port: z.number(),
  token: z.string(),
  terminals: z.boolean().optional(),
})
type Link = z.infer<typeof Link>
/** screens는 이 데몬에 열어 둔 화면 연결이다. */
type Live = { link: Link; conn: DaemonConnection; screens: Set<WebSocket> }

export type LinkFailure = 'bad_code' | 'not_tailnet' | 'refused' | 'unreachable'
const MESSAGES: Record<LinkFailure, string> = {
  bad_code: 'Pitter 데몬 등록 코드가 아니다',
  not_tailnet: '테일넷 주소가 아닌 데몬에는 연결하지 않는다',
  refused: '코드가 맞지 않거나 만료됐다',
  unreachable: 'Pitter 데몬에 연결할 수 없다',
}

export class LinkRefused extends Error {
  constructor(readonly code: LinkFailure) {
    super(MESSAGES[code])
  }
}

/** 데몬을 새 버전으로 바꾸지 못했다. */
export class UpdateFailed extends Error {
  constructor(
    message: string,
    readonly code: 'update_failed' | 'update_reverted' | 'update_timeout' | 'update_older' = 'update_failed',
  ) {
    super(message)
  }
}

/** 데몬에 화면을 켜고 끄라고 했지만 닿지 않았거나 데몬이 받지 않았다. */
export class ScreenFailed extends Error {}

/** 기기마다 krill 데몬을 하나까지 붙인다. 'state'와 'sessions'는 바뀐 기기의 id를 준다. */
export class DaemonLinks extends EventEmitter<{ state: [hostId: string]; sessions: [hostId: string] }> {
  private readonly live = new Map<string, Live>()
  private readonly updating = new Set<string>()
  private readonly ours: { data: Buffer; sha256: string; app: string; build: number | undefined } | undefined

  constructor(
    private readonly store: Store,
    private readonly log: (line: string) => void,
    /** 이 앱에 든 데몬 파일. 없으면 업데이트를 알리지 않는다. */
    daemonFile?: string,
    /** 시험에서 짧게 줄인다. */
    private readonly switchMs = SWITCH_MS,
  ) {
    super()
    this.ours = daemonFile ? readDaemon(daemonFile, log) : undefined
  }

  start(): void {
    for (const doc of this.store.listDocs(KIND)) this.track(Link.parse(doc))
  }

  stop(): void {
    for (const { conn, screens } of this.live.values()) {
      conn.stop()
      for (const ws of screens) ws.terminate()
    }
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
    this.log(`Pitter 데몬 연결: ${hostId.slice(0, 8)}`)
    this.emit('state', hostId)
  }

  /** 데몬의 토큰도 해제한다. 데몬이 꺼져 있으면 이쪽만 지운다. */
  async unlink(hostId: string): Promise<void> {
    const found = this.live.get(hostId)
    if (!found) return
    const { link, conn, screens } = found
    this.live.delete(hostId)
    this.store.deleteDoc(KIND, hostId)
    conn.stop()
    conn.endStreams()
    for (const ws of screens) ws.terminate()
    this.emit('state', hostId)
    this.emit('sessions', hostId)
    const res = await call(`http://${link.address}:${link.port}/v1/self`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${link.token}` },
    })
    if (!res?.ok) this.log(`Pitter 데몬의 등록은 남아 있을 수 있다: ${hostId.slice(0, 8)}`)
  }

  updateState(hostId: string): NonNullable<HostSummary['daemon']>['update'] {
    const conn = this.get(hostId)
    if (!conn || !this.ours) return undefined
    if (this.updating.has(hostId)) return 'updating'
    if (conn.state !== 'connected' || conn.app === this.ours.app) return undefined
    if (!conn.app) return 'manual'
    // 번호가 없으면 번호를 넣기 전 버전이다. 같으면 앞뒤를 모르므로 바꿀 수 있게 둔다.
    return (this.ours.build ?? 0) < (conn.build ?? 0) ? 'app_older' : 'available'
  }

  /** 이 앱에 든 데몬을 보내고, 그 버전으로 다시 붙을 때까지 기다린다. */
  async update(hostId: string): Promise<void> {
    const found = this.live.get(hostId)
    const { ours } = this
    const state = this.updateState(hostId)
    if (state === 'app_older') throw tooOld()
    if (!found || !ours || state !== 'available') throw new UpdateFailed('업데이트할 것이 없다')
    this.updating.add(hostId)
    this.emit('state', hostId)
    try {
      await this.sendUpdate(hostId, found, ours)
      this.log(`Pitter 데몬 업데이트: ${hostId.slice(0, 8)} ${ours.app}`)
    } finally {
      this.updating.delete(hostId)
      this.emit('state', hostId)
    }
  }

  /**
   * 데몬에 화면 켜기·끄기를 청한다. 상태는 고치지 않는다. 데몬이 'screen' 메시지로 알리면 그때 바뀐다.
   * 닿지 않았거나 200이 아니면 모두 실패다.
   */
  async setScreen(hostId: string, enabled: boolean): Promise<void> {
    const found = this.live.get(hostId)
    if (!found) throw new ScreenFailed('이 기기에 연결한 Pitter 데몬이 없다')
    const { link } = found
    const res = await call(`http://${link.address}:${link.port}/v1/screen`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${link.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ enabled }),
    })
    if (!res) throw new ScreenFailed(MESSAGES.unreachable)
    if (!res.ok) throw new ScreenFailed(`Pitter 데몬이 화면 설정을 받지 않았다: ${res.status}`)
  }

  /**
   * 데몬의 화면에 새로 붙는다. 등록한 데몬이 없으면 undefined. 등록을 해제하면 이 연결도 끊는다.
   * 받은 쪽이 바로 'error'를 들어야 한다. 오류 글에는 주소가 있어 기록하지 않는다.
   */
  openScreen(hostId: string): WebSocket | undefined {
    const found = this.live.get(hostId)
    if (!found) return undefined
    const { link, screens } = found
    const ws = new WebSocket(`ws://${link.address}:${link.port}/v1/screen`, {
      headers: { authorization: `Bearer ${link.token}` },
      handshakeTimeout: REQUEST_MS,
      perMessageDeflate: false,
    })
    screens.add(ws)
    ws.once('close', () => screens.delete(ws))
    return ws
  }

  private async sendUpdate(
    hostId: string,
    { link, conn }: Live,
    ours: NonNullable<DaemonLinks['ours']>,
  ): Promise<void> {
    const res = await call(
      `http://${link.address}:${link.port}/v1/update`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${link.token}`, 'x-krill-sha256': ours.sha256 },
        body: new Uint8Array(ours.data),
      },
      UPLOAD_MS,
    )
    if (!res) throw new UpdateFailed(MESSAGES.unreachable)
    if (res.status === 412) throw tooOld()
    if (!res.ok) throw new UpdateFailed(`Pitter 데몬이 새 버전을 받지 않았다: ${res.status}`)
    // 데몬이 바뀌면 연결이 한 번 끊긴다. 다시 붙었는데 새 버전이 아니면 되돌아온 것이다.
    let left = false
    let since: number | undefined
    for (const until = Date.now() + this.switchMs; Date.now() < until; await new Promise((r) => setTimeout(r, 100))) {
      if (this.get(hostId) !== conn) throw new UpdateFailed('업데이트하는 동안 연결을 해제했다')
      if (conn.state !== 'connected') {
        left = true
        since = undefined
      } else if (conn.app === ours.app) {
        since ??= Date.now()
        if (Date.now() - since >= SETTLE_MS) return
      } else if (left) throw new UpdateFailed('새 버전이 켜지지 않아 앞 버전으로 돌아갔다', 'update_reverted')
    }
    throw new UpdateFailed('새 버전이 켜졌는지 확인하지 못했다', 'update_timeout')
  }

  /** hello가 알린 맡는 일을 저장한다. 서버를 다시 켜도 첫 hello 전에 맞게 보내려는 것이다. */
  private remember({ link, conn }: Live): void {
    if (this.live.get(link.hostId)?.conn !== conn || (link.terminals === false) === !conn.terminals) return
    if (conn.terminals) delete link.terminals
    else link.terminals = false
    this.store.saveDoc(KIND, link.hostId, link, Date.now())
  }

  private track(link: Link): void {
    const conn = new DaemonConnection({ ...link, terminals: link.terminals !== false, log: this.log })
    const found: Live = { link, conn, screens: new Set() }
    this.live.set(link.hostId, found)
    conn.on('state', () => {
      this.remember(found)
      this.emit('state', link.hostId)
    })
    conn.on('sessions', () => this.emit('sessions', link.hostId))
    conn.start()
  }
}

const tooOld = () => new UpdateFailed('이 앱에 든 데몬이 더 오래됐다', 'update_older')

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

async function call(url: string, init: RequestInit, timeoutMs = REQUEST_MS): Promise<Response | undefined> {
  return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }).catch(() => undefined)
}

function readDaemon(path: string, log: (line: string) => void) {
  try {
    const data = readFileSync(path)
    const sha256 = createHash('sha256').update(data).digest('hex')
    return { data, sha256, app: appId(sha256), build: buildOf(data) }
  } catch (e) {
    log(`앱에 든 Pitter 데몬을 읽지 못했다: ${(e as NodeJS.ErrnoException).code ?? '알 수 없는 오류'}`)
    return undefined
  }
}
