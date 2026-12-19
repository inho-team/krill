/**
 * xterm onData를 짧은 시간 모아 한 번에 보낸다.
 * 붙여 넣기와 한글 조합 입력이 여러 메시지로 쪼개지면 orca 쪽 입력 순서가 흔들릴 수 있다.
 */
export function createInputBatcher(
  send: (data: string) => void,
  opts: { delayMs?: number; maxBytes?: number } = {},
): { push(data: string): void; flush(): void } {
  const delayMs = opts.delayMs ?? 16
  // 프로토콜 한도(1,000,000자)보다 작게 끊는다.
  const maxBytes = opts.maxBytes ?? 256 * 1024
  let buf = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (!buf) return
    const data = buf
    buf = ''
    send(data)
  }
  return {
    push(data) {
      // Enter로 끝난 입력 뒤에 새 입력이 오면 따로 보낸다. 붙여 넣기는 onData 한 번에 오므로 그대로 한 묶음이다.
      if (buf.endsWith('\r')) flush()
      buf += data
      if (buf.length > maxBytes) return flush()
      timer ??= setTimeout(flush, delayMs)
    },
    flush,
  }
}
