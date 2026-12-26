/** Length of the log's tail to look for in the replay buffer. */
const TAIL = 4096

/**
 * Finds where to join the host's replay buffer (replay) after the record left by the daemon (log).
 * gap is false only when it surely continues. With gap, rest is the whole replay buffer.
 */
export function resumeFrom(log: Buffer, replay: Buffer, truncated: boolean): { gap: boolean; rest: Buffer } {
  // If the front was not cut, the replay buffer starts from the first output, so length alone decides the place.
  if (!truncated && replay.length >= log.length) return { gap: false, rest: replay.subarray(log.length) }
  const tail = log.subarray(-TAIL)
  const at = tail.length ? replay.indexOf(tail) : -1
  const unique = at >= 0 && replay.indexOf(tail, at + 1) < 0
  return unique ? { gap: false, rest: replay.subarray(at + tail.length) } : { gap: true, rest: replay }
}
