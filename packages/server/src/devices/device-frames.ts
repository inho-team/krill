import { encodeDeviceFrame, type DeviceFrameKind } from '@pitter/protocol'
import { setState, type Frame, type Session, type ViewerQueue } from './device-session.js'
import { jpegSize } from './mjpeg.js'

/** If ws.bufferedAmount is larger than this, nothing is sent to that screen and only the queue is updated. */
export const VIEWER_BUFFER_LIMIT = 1024 * 1024
/** Queue limit for an H.264 screen. Beyond it, deltas are dropped until the next keyframe. */
export const H264_QUEUE_LIMIT = 2 * 1024 * 1024
/** Interval (ms) for retrying the queue of a blocked screen. ws has no buffer-drained event. */
const FLUSH_POLL_MS = 50

const bytesOf = (q: Frame[]) => q.reduce((n, f) => n + f.bytes.length, 0)

export function onJpeg(s: Session, gen: number, jpeg: Buffer): void {
  if (s.closed || gen !== s.gen) return
  const size = jpegSize(jpeg)
  // When receiving both, report the H.264 size (if the two images differ in size, the state would keep flipping).
  if (size && !s.video?.h264) resize(s, size)
  const f: Frame = { kind: 1, bytes: encodeDeviceFrame(1, size?.width ?? 0, size?.height ?? 0, Date.now(), jpeg) }
  s.lastJpeg = f
  s.lastFrameAt = Date.now()
  for (const q of s.viewers) {
    if (!q.jpeg && s.video?.h264Path) continue
    q.queue = [f]
    flush(q)
  }
}

export function resize(s: Session, size: { width: number; height: number }): void {
  if (size.width === s.size?.width && size.height === s.size.height) return
  s.size = size
  // Live only once the input connection is ready too. Before that, just remember the size.
  if (s.state.state === 'live') setState(s, { state: 'live', ...size })
}

export function pushH264(
  s: Session,
  what: 'config' | 'key' | 'delta',
  size: { width: number; height: number },
  ptsMs: number,
  data: Uint8Array,
): void {
  const kind: DeviceFrameKind = what === 'config' ? 2 : what === 'key' ? 3 : 4
  const f: Frame = { kind, bytes: encodeDeviceFrame(kind, size.width, size.height, ptsMs, data) }
  // Cache for new screens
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
    if (q.jpeg) continue
    if (kind === 2) q.queue.push(f)
    else if (kind === 3) {
      // Delayed frames before a keyframe are not needed. Keep only a config not sent yet.
      const cfg = q.queue.filter((x) => x.kind === 2).at(-1)
      q.queue = cfg ? [cfg, f] : [f]
      q.dropping = false
    } else {
      if (q.dropping) continue
      q.queue.push(f)
      if (bytesOf(q.queue) > H264_QUEUE_LIMIT) {
        q.queue = q.queue.filter((x) => x.kind !== 4)
        q.dropping = true
        s.video?.behind(q)
      }
    }
    flush(q)
  }
}

/** Sends the queue if the buffer is within the limit. If blocked, looks again shortly. */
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
