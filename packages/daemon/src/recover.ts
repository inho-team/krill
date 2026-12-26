/** A shorter overlap than this could be the same characters by chance. */
const MIN_OVERLAP = 16

/**
 * Appends the output produced while the daemon was gone to the records (log).
 * received is the output that arrived after reattaching (none for shells that already ended, since it is not sent again); replay is the host's replay buffer up to that point (the latest 512 KiB).
 * gap is false only when it is confirmed that no output is missing.
 */
export function recover(input: { log: Buffer; received?: Buffer; replay: Buffer; truncated: boolean }): {
  gap: boolean
  rest: Buffer
} {
  const { log, received = Buffer.alloc(0), replay, truncated } = input
  const overlap = findOverlap(log, replay, truncated)
  // If it is continuous, the received output must equal the end of what follows the log.
  if (overlap !== undefined) {
    const rest = replay.subarray(overlap)
    if (rest.length >= received.length && rest.subarray(rest.length - received.length).equals(received))
      return { gap: false, rest }
  }
  // The replay buffer may include output already in the log, so use the received output first.
  const useReplay = !input.received || (log.length === 0 && replay.length > received.length)
  return { gap: true, rest: useReplay ? replay : received }
}

/** Length of the start of the replay buffer that overlaps the end of the log. undefined if not certain. */
function findOverlap(log: Buffer, replay: Buffer, truncated: boolean): number | undefined {
  // If the front was not cut off, it holds everything from the first output, so it must start with the whole log.
  if (!truncated) return replay.subarray(0, log.length).equals(log) ? log.length : undefined
  if (replay.length < MIN_OVERLAP) return undefined
  const start = replay.subarray(0, MIN_OVERLAP)
  let found: number | undefined
  for (let at = log.indexOf(start, Math.max(0, log.length - replay.length)); at >= 0; at = log.indexOf(start, at + 1)) {
    const length = log.length - at
    if (!replay.subarray(0, length).equals(log.subarray(at))) continue
    if (found !== undefined) return undefined
    found = length
  }
  return found
}
