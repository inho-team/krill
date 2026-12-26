/**
 * Sends input in order for each terminal. Input that arrives while sending is gathered and sent together next.
 * A one-shot orca request opens a socket each time, so sending key by key mixes up the order and is slow.
 * Input after one that ends with Enter (\r) is not merged, though. If a shell gets "command1\rcommand2\r" at once, it does not run the second command.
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
