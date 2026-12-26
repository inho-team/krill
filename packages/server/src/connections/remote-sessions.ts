import type { RemoteFiles } from '@pitter/connections'
import type { ConnectionResult } from '@pitter/protocol'
import type { Held } from './ssh-links.js'
import type { SshOpener } from './ssh-opener.js'

/** 파일을 보지 않는 채로 이만큼 지나면 끊는다. */
const IDLE_MS = 5 * 60_000

type Session = { held: Held; files: RemoteFiles; home: string; idle?: NodeJS.Timeout }
export type Lease = { files: RemoteFiles; release(): void }

/** 저장한 서버의 파일용 연결. 터미널이 열려 있으면 그 연결에 채널만 더한다. */
export class RemoteSessions {
  private readonly live = new Map<string, Session>()
  /** 남은 전송이 있으면 보지 않아도 끊지 않는다. */
  busy: (connectionId: string) => boolean = () => false

  constructor(
    private readonly opener: SshOpener,
    private readonly idleMs = IDLE_MS,
  ) {
    opener.on('dropped', (id) => this.drop(id))
  }

  /** 연다. 이미 열려 있으면 그것을 쓴다. */
  async open(connectionId: string): Promise<ConnectionResult> {
    const opened = (home: string) => ({ state: 'files', connectionId, home }) as const
    const now = this.find(connectionId)
    if (now) return opened(now.home)
    return this.opener.open(connectionId, async (held) => {
      const files = await held.link.openFiles()
      const home = await files.home()
      // 두 화면이 함께 열었으면 먼저 열린 것을 쓴다.
      const other = this.find(connectionId)
      if (other) {
        files.close()
        this.opener.links.give(held)
        return opened(other.home)
      }
      const session: Session = { held, files, home }
      this.live.set(connectionId, session)
      this.touch(connectionId, session)
      return opened(home)
    })
  }

  /** 열려 있으면 준다. 쓸 때마다 끊는 시간을 미룬다. */
  find(connectionId: string): { files: RemoteFiles; home: string } | undefined {
    const session = this.live.get(connectionId)
    if (!session) return undefined
    if (session.files.closed) {
      this.end(connectionId, session)
      return undefined
    }
    this.touch(connectionId, session)
    return session
  }

  /** 전송 하나가 쓸 채널. 큰 전송이 폴더 보기를 막지 않게 따로 연다. 열린 연결이 없으면 undefined. */
  async lease(connectionId: string): Promise<Lease | undefined> {
    if (!this.find(connectionId)) return undefined
    const held = this.opener.links.share(this.live.get(connectionId)!.held)
    const give = () => this.opener.links.give(held)
    try {
      const files = await held.link.openFiles()
      return {
        files,
        release: () => {
          files.close()
          give()
        },
      }
    } catch (e) {
      give()
      throw e
    }
  }

  close(): void {
    for (const id of this.live.keys()) this.drop(id)
  }

  private drop(connectionId: string): void {
    const session = this.live.get(connectionId)
    if (session) this.end(connectionId, session)
  }

  private end(connectionId: string, session: Session): void {
    clearTimeout(session.idle)
    this.live.delete(connectionId)
    session.files.close()
    this.opener.links.give(session.held)
  }

  private touch(connectionId: string, session: Session): void {
    clearTimeout(session.idle)
    session.idle = setTimeout(() => {
      if (this.busy(connectionId)) this.touch(connectionId, session)
      else this.end(connectionId, session)
    }, this.idleMs)
    session.idle.unref()
  }
}
