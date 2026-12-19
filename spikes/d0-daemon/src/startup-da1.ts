const QUERY = '\x1b[c'
const REPLY = '\x1b[?61;4c'
/** 시작 질의는 맨 앞에 온다. 이만큼 지나면 더 찾지 않는다. */
const STARTUP_CHARS = 4096

/**
 * 새 ConPTY는 시작할 때 단말 종류(DA1)를 묻고, 답이 없으면 약 3초 동안 셸 출력을 미룬다.
 * 질의는 첫 조각이 아니라 그다음 조각에 올 수 있고, 조각 경계에서 잘릴 수도 있다.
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
