import type { ScrcpyPacket, ScrcpySession } from '@pitter/orca-client'
import { encodeDeviceFrame, type DeviceFrameKind } from '@pitter/protocol'
import { setState, type Frame, type Session, type ViewerQueue } from './device-session.js'
import { jpegSize } from './mjpeg.js'

/** ws.bufferedAmount가 이보다 크면 그 화면에는 보내지 않고 대기열만 갱신한다. */
export const VIEWER_BUFFER_LIMIT = 1024 * 1024
/** H.264 화면 대기열 한도. 넘으면 다음 키프레임까지 delta를 버린다. */
export const H264_QUEUE_LIMIT = 2 * 1024 * 1024
/** 막힌 화면의 대기열을 다시 보내 보는 간격(ms). ws에는 버퍼 비움 이벤트가 없다. */
const FLUSH_POLL_MS = 50

const bytesOf = (q: Frame[]) => q.reduce((n, f) => n + f.bytes.length, 0)

export function onJpeg(s: Session, gen: number, jpeg: Buffer): void {
  if (s.closed || gen !== s.gen) return
  const size = jpegSize(jpeg)
  if (size && (size.width !== s.size?.width || size.height !== s.size?.height)) {
    s.size = size
    // 입력 연결까지 끝나야 live다. 그 전이면 크기만 기억한다.
    if (s.state.state === 'live') setState(s, { state: 'live', ...size })
  }
  const f: Frame = { kind: 1, bytes: encodeDeviceFrame(1, size?.width ?? 0, size?.height ?? 0, Date.now(), jpeg) }
  s.lastJpeg = f
  s.lastJpegAt = Date.now()
  for (const q of s.viewers) {
    q.queue = [f]
    flush(q)
  }
}

export function onH264(s: Session, gen: number, sc: ScrcpySession, p: ScrcpyPacket): void {
  if (s.closed || gen !== s.gen) return
  if (sc.width !== s.state.width || sc.height !== s.state.height)
    setState(s, { state: 'live', width: sc.width, height: sc.height })
  const kind: DeviceFrameKind = p.kind === 'config' ? 2 : p.kind === 'key' ? 3 : 4
  const f: Frame = { kind, bytes: encodeDeviceFrame(kind, sc.width, sc.height, p.ptsMs, p.data) }
  // 새 화면용 캐시
  if (kind === 2) s.config = f
  else if (kind === 3) {
    s.gop = [f]
    s.gopBroken = false
  } else if (!s.gopBroken) {
    s.gop.push(f)
    if (bytesOf(s.gop) > H264_QUEUE_LIMIT) {
      s.gop = s.gop.slice(0, 1)
      s.gopBroken = true
    }
  }
  for (const q of s.viewers) {
    if (kind === 2) q.queue.push(f)
    else if (kind === 3) {
      // 키프레임 앞의 밀린 프레임은 필요 없다. 아직 못 보낸 config만 남긴다.
      const cfg = q.queue.filter((x) => x.kind === 2).at(-1)
      q.queue = cfg ? [cfg, f] : [f]
      q.dropping = false
    } else {
      if (q.dropping) continue
      q.queue.push(f)
      if (bytesOf(q.queue) > H264_QUEUE_LIMIT) {
        q.queue = q.queue.filter((x) => x.kind !== 4)
        q.dropping = true
      }
    }
    flush(q)
  }
}

/** 버퍼가 한도 안이면 대기열을 보낸다. 막혔으면 잠시 뒤 다시 본다. */
export function flush(q: ViewerQueue): void {
  try {
    while (q.queue.length > 0 && q.v.bufferedAmount() <= VIEWER_BUFFER_LIMIT) q.v.frame(q.queue.shift()!.bytes)
  } catch {
    q.queue = []
    return
  }
  if (q.queue.length > 0 && !q.timer) {
    q.timer = setTimeout(() => {
      q.timer = undefined
      flush(q)
    }, FLUSH_POLL_MS)
    q.timer.unref?.()
  }
}
