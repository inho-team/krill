/** 이보다 짧게 겹치면 우연히 같은 글자일 수 있다. */
const MIN_OVERLAP = 16

/**
 * 데몬이 없던 동안의 출력을 기록(log) 뒤에 잇는다.
 * received는 다시 붙은 뒤 온 출력(이미 끝난 셸은 다시 주지 않으므로 없다), replay는 그 시점까지의 호스트 재생 버퍼(최근 512KiB)다.
 * 빠진 출력이 없다고 확인될 때만 gap이 false다.
 */
export function recover(input: { log: Buffer; received?: Buffer; replay: Buffer; truncated: boolean }): {
  gap: boolean
  rest: Buffer
} {
  const { log, received = Buffer.alloc(0), replay, truncated } = input
  const overlap = findOverlap(log, replay, truncated)
  // 이어졌다면 받은 출력은 기록 뒤에 올 부분의 끝과 같아야 한다.
  if (overlap !== undefined) {
    const rest = replay.subarray(overlap)
    if (rest.length >= received.length && rest.subarray(rest.length - received.length).equals(received))
      return { gap: false, rest }
  }
  // 재생 버퍼에는 이미 기록한 출력이 섞여 있을 수 있어 받은 출력을 먼저 쓴다.
  const useReplay = !input.received || (log.length === 0 && replay.length > received.length)
  return { gap: true, rest: useReplay ? replay : received }
}

/** 재생 버퍼의 앞부분 가운데 기록의 끝과 겹치는 길이. 확실하지 않으면 undefined. */
function findOverlap(log: Buffer, replay: Buffer, truncated: boolean): number | undefined {
  // 앞이 잘리지 않았으면 첫 출력부터 있으므로 기록 전체로 시작해야 한다.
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
