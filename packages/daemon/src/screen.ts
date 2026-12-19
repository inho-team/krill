import serialize from '@xterm/addon-serialize'
import xterm from '@xterm/headless'
import { SequenceGate } from './sequence-gate.js'
import type { Checkpoint, LogRecord } from './session-log.js'

const SCROLLBACK = 5000

/** 데몬이 유지하는 터미널 화면. 쓰기와 크기 변경은 부른 순서대로 반영된다. */
export class Screen {
  private readonly terminal: InstanceType<typeof xterm.Terminal>
  private readonly serializer = new serialize.SerializeAddon()
  private readonly gate = new SequenceGate()

  constructor(cols: number, rows: number) {
    this.terminal = new xterm.Terminal({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true })
    this.terminal.loadAddon(this.serializer)
  }

  static from(
    saved: { checkpoint?: Checkpoint; records: LogRecord[] },
    initial: { cols: number; rows: number },
  ): Screen {
    const { cols, rows, serialized } = { serialized: '', ...initial, ...saved.checkpoint }
    const screen = new Screen(cols, rows)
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
    this.terminal.write('', () => this.terminal.onData(reply))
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
