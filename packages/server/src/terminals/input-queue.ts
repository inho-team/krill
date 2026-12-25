/**
 * 터미널마다 입력을 순서대로 보낸다. 보내는 중에 들어온 입력은 모아 다음 한 번에 보낸다.
 * orca 단발 요청은 요청마다 소켓을 열어서, 키마다 따로 보내면 순서가 섞이고 느리다.
 * 다만 Enter(\r)로 끝난 입력 뒤의 입력은 합치지 않는다. 셸이 "명령1\r명령2\r"를 한 번에 받으면 뒤 명령을 실행하지 않는다.
 */
export class InputQueue {
  private pending: string[] = []
  private running = false

  constructor(
    private readonly send: (data: string) => Promise<void>,
    private readonly onError: (e: unknown) => void,
  ) {}

  push(data: string): void {
    const last = this.pending.length - 1
    if (last >= 0 && !this.pending[last]!.endsWith('\r')) this.pending[last] += data
    else this.pending.push(data)
    if (!this.running) void this.drain()
  }

  private async drain(): Promise<void> {
    this.running = true
    try {
      for (let data = this.pending.shift(); data !== undefined; data = this.pending.shift()) {
        try {
          await this.send(data)
        } catch (e) {
          this.onError(e)
        }
      }
    } finally {
      this.running = false
    }
  }
}
