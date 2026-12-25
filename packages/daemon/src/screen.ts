import { measureWideEmoji } from '@pitter/protocol'
import serialize from '@xterm/addon-serialize'
import unicode11 from '@xterm/addon-unicode11'
import xterm from '@xterm/headless'
import { AgentStatus, parseStatus, STATUS_REPLY, type SavedStatus } from './program-status.js'
import type { AgentState } from './protocol.js'
import { SequenceGate } from './sequence-gate.js'
import type { Checkpoint, LogRecord } from './session-log.js'

const SCROLLBACK = 5000

/** 데몬이 유지하는 터미널 화면. 쓰기와 크기 변경은 부른 순서대로 반영된다. */
export class Screen {
  private readonly terminal: InstanceType<typeof xterm.Terminal>
  private readonly serializer = new serialize.SerializeAddon()
  private readonly gate = new SequenceGate()
  private reply: ((data: string) => void) | undefined
  private agentListener: ((agent: AgentState | undefined) => void) | undefined

  constructor(
    cols: number,
    rows: number,
    readonly status = new AgentStatus(),
  ) {
    this.terminal = new xterm.Terminal({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true })
    this.terminal.loadAddon(this.serializer)
    this.terminal.loadAddon(new unicode11.Unicode11Addon())
    measureWideEmoji(this.terminal)
    const { parser } = this.terminal
    parser.registerOscHandler(7501, (body) => {
      const report = parseStatus(body)
      // 단말 종류(DA1)를 함께 묻는 프로그램이 있다. 그 답보다 먼저 가도록 여기서 바로 답한다.
      if (report === 'query') this.reply?.(STATUS_REPLY)
      else if (report) this.changeStatus(() => this.status.apply(report, Date.now()))
      return true
    })
    // 셸 프롬프트가 다시 나오거나 단말을 초기화하면 프로그램이 끝난 것이다.
    const ended = () => {
      this.changeStatus(() => this.status.reset())
      return false
    }
    parser.registerOscHandler(133, (body) => (/^A(;|$)/.test(body) ? ended() : false))
    parser.registerEscHandler({ final: 'c' }, ended)
  }

  static from(
    saved: { checkpoint?: Checkpoint; records: LogRecord[] },
    initial: { cols: number; rows: number },
    status?: SavedStatus,
  ): Screen {
    const { cols, rows, serialized } = { serialized: '', ...initial, ...saved.checkpoint }
    const screen = new Screen(cols, rows, new AgentStatus(status))
    if (serialized) screen.terminal.write(serialized)
    for (const r of saved.records) {
      if (r.type === 'output') screen.write(r.data)
      else screen.resize(r.cols, r.rows)
    }
    return screen
  }

  /**
   * 이 뒤에 쓰는 출력에 커서 위치 같은 질의가 있으면 답을 reply로 준다. 지금까지 쓴 것에는 답하지 않는다.
   * 답이 없으면 ConPTY와 프로그램이 기다리느라 멈춘다.
   */
  answer(reply: (data: string) => void): void {
    this.terminal.write('', () => {
      this.terminal.onData(reply)
      this.reply = reply
    })
  }

  /** 지금까지 쓴 것을 반영한 뒤 한 번, 그 뒤로 에이전트 상태가 바뀔 때마다 부른다. */
  onAgent(listener: (agent: AgentState | undefined) => void): void {
    this.terminal.write('', () => {
      this.agentListener = listener
      listener(this.status.current)
    })
  }

  private changeStatus(change: () => void): void {
    const before = JSON.stringify(this.status.saved)
    change()
    if (JSON.stringify(this.status.saved) !== before) this.agentListener?.(this.status.current)
  }

  /** 프로그램이 정한 창 제목. */
  onTitle(listener: (title: string) => void): void {
    this.terminal.onTitleChange(listener)
  }

  /** 이번에 화면에 반영한 만큼을 돌려준다. 끝이 잘린 제어 문자는 나머지가 올 때 함께 반영한다. */
  write(data: Buffer): Buffer {
    const shown = this.gate.push(data)
    if (shown.length) this.terminal.write(shown)
    return shown
  }

  /** 받았지만 아직 화면에 반영하지 않은 끝부분. */
  get held(): Buffer {
    return this.gate.held
  }

  /** write는 나중에 처리되므로 크기도 같은 줄에 세운다. */
  resize(cols: number, rows: number): void {
    this.terminal.write('', () => this.terminal.resize(cols, rows))
  }

  /** 이 호출 전에 쓴 것까지만 담은 화면. */
  snapshot(): Promise<Checkpoint> {
    return new Promise((ok, fail) =>
      this.terminal.write('', () => {
        try {
          ok({ serialized: this.serializer.serialize(), cols: this.terminal.cols, rows: this.terminal.rows })
        } catch (e) {
          fail(e as Error)
        }
      }),
    )
  }

  /** 기다리던 스냅샷까지 끝낸 뒤 없앤다. */
  dispose(): void {
    this.terminal.write('', () => this.terminal.dispose())
  }
}
