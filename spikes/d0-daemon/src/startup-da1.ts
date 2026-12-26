const QUERY = '\x1b[c'
const REPLY = '\x1b[?61;4c'
/** The startup query comes at the very front. After this much has passed, stop looking. */
const STARTUP_CHARS = 4096

/**
 * A new ConPTY asks for the terminal type (DA1) at startup and, without an answer, holds back shell output for about 3 seconds.
 * The query may come in the piece after the first one, and may be cut at a piece boundary.
 */
export class StartupDa1 {
  private held = ''
  private seen = 0
  private done = false

  push(chunk: string): { rest: string; reply?: string } {
    if (this.done) return { rest: chunk }
    const output = this.held + chunk
    this.held = ''
    const at = output.indexOf(QUERY)
    if (at >= 0) {
      this.done = true
      return { rest: output.slice(0, at) + output.slice(at + QUERY.length), reply: REPLY }
    }
    this.seen += chunk.length
    if (this.seen > STARTUP_CHARS) {
      this.done = true
      return { rest: output }
    }
    for (const part of ['\x1b[', '\x1b']) {
      if (output.endsWith(part)) {
        this.held = part
        return { rest: output.slice(0, -part.length) }
      }
    }
    return { rest: output }
  }
}
