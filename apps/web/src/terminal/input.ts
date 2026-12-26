/**
 * Collects xterm onData for a short time and sends it at once.
 * If a paste or Hangul composition is split into several messages, the input order on the orca side may be disturbed.
 */
export function createInputBatcher(
  send: (data: string) => void,
  opts: { delayMs?: number; maxBytes?: number } = {},
): { push(data: string): void; flush(): void } {
  const delayMs = opts.delayMs ?? 16
  // Cuts below the protocol limit (1,000,000 characters).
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
      // New input after input ending in Enter is sent separately. A paste arrives in a single onData, so it stays one bundle.
      if (buf.endsWith('\r')) flush()
      buf += data
      if (buf.length > maxBytes) return flush()
      timer ??= setTimeout(flush, delayMs)
    },
    flush,
  }
}
