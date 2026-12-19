/** 재생 버퍼에서 찾아볼 기록 꼬리의 길이. */
const TAIL = 4096

/**
 * 데몬이 없던 동안의 출력을 기록(log) 뒤에 잇는다.
 * received는 다시 붙은 뒤 온 출력, replay는 그 시점까지의 호스트 재생 버퍼(최근 512KiB)다.
 * 기록의 끝이 재생 버퍼 안에서 확인될 때만 gap이 false다.
 */
export function recover(input: { log: Buffer; received: Buffer; replay: Buffer; truncated: boolean }): {
  gap: boolean
  rest: Buffer
} {
  const { log, received, replay, truncated } = input
  // 앞이 잘리지 않았으면 재생 버퍼는 첫 출력부터 있으므로 길이만으로 자리가 정해진다.
  if (!truncated && replay.length >= log.length) return { gap: false, rest: replay.subarray(log.length) }
  const tail = log.subarray(-TAIL)
  const at = tail.length ? replay.indexOf(tail) : -1
  if (at >= 0 && replay.indexOf(tail, at + 1) < 0) return { gap: false, rest: replay.subarray(at + tail.length) }
  // 확인할 수 없다. 재생 버퍼에는 이미 기록한 출력이 섞여 있을 수 있어 받은 출력을 먼저 쓴다.
  const useReplay = received.length === 0 || (log.length === 0 && replay.length > received.length)
  return { gap: true, rest: useReplay ? replay : received }
}
