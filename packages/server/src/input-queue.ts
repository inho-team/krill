/**
 * 터미널마다 입력을 순서대로 보낸다. 보내는 중에 들어온 입력은 모아 다음 한 번에 보낸다.
 * orca 단발 요청은 요청마다 소켓을 열어서, 키마다 따로 보내면 순서가 섞이고 느리다.
 */
export class InputQueue {
  private pending = ''
  private running = false

  constructor(
    private readonly send: (data: string) => Promise<void>,
    private readonly onError: (e: unknown) => void,
  ) {}

  push(data: string): void {
    this.pending += data
    if (!this.running) void this.drain()
  }

  private async drain(): Promise<void> {
    this.running = true
    try {
      while (this.pending) {
        const data = this.pending
        this.pending = ''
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
