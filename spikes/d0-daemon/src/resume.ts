/** 재생 버퍼에서 찾아볼 기록 꼬리의 길이. */
const TAIL = 4096

/**
 * 데몬이 남긴 기록(log) 뒤에 호스트의 재생 버퍼(replay)를 이어 붙일 자리를 찾는다.
 * 확실히 이어질 때만 gap이 false다. gap이면 rest는 재생 버퍼 전체다.
 */
export function resumeFrom(log: Buffer, replay: Buffer, truncated: boolean): { gap: boolean; rest: Buffer } {
  // 앞이 잘리지 않았으면 재생 버퍼는 첫 출력부터 있으므로 길이만으로 자리가 정해진다.
  if (!truncated && replay.length >= log.length) return { gap: false, rest: replay.subarray(log.length) }
  const tail = log.subarray(-TAIL)
  const at = tail.length ? replay.indexOf(tail) : -1
  const unique = at >= 0 && replay.indexOf(tail, at + 1) < 0
  return unique ? { gap: false, rest: replay.subarray(at + tail.length) } : { gap: true, rest: replay }
}
