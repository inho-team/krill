import { request as httpRequest, type IncomingMessage } from 'node:http'
import { serveSimVideoReader, type ServeSimVideoPacket } from '@pitter/orca-client'
import { DeviceError, errorKind } from './device-errors.js'
import { flush, onJpeg, pushH264, resize } from './device-frames.js'
import { Stale, type Closer, type IosVideo, type Session, type ViewerQueue } from './device-session.js'
import { MjpegParser } from './mjpeg.js'

/** Limit (ms) for waiting for the iOS screen response and input connection. */
export const IOS_START_TIMEOUT_MS = 10_000
/** If one screen asks for a keyframe again more than this many times within this period, it cannot keep up with H.264 (same as orca). */
const RESYNC_WINDOW_MS = 10_000
const RESYNC_LIMIT = 3

/** Chooses the video a screen receives. Android video has frequent keyframes and no JPEG, so it is left as is. */
export function want(s: Session, q: ViewerQueue, what: 'key' | 'jpeg'): void {
  if (s.platform !== 'ios') return
  if (what === 'key') return resync(s, q)
  if (q.jpeg) return
  q.jpeg = true
  q.dropping = false
  q.queue = s.lastJpeg ? [s.lastJpeg] : []
  flush(q)
  syncVideo(s)
}

/** Opens the video that the current screens can draw. Closes connections no longer needed. If H.264 does not work, switches to JPEG. */
export async function openVideo(s: Session, v: IosVideo): Promise<void> {
  const viewers = [...s.viewers]
  const h264 = v.h264Path !== undefined && !(viewers.length > 0 && viewers.every((q) => q.jpeg))
  const jpeg = v.h264Path === undefined || viewers.some((q) => q.jpeg)
  if (!h264) {
    v.h264?.()
    v.h264 = undefined
    s.config = undefined
    s.gop = []
    s.gopBroken = false
  }
  if (!jpeg) {
    v.jpeg?.()
    v.jpeg = undefined
    s.lastJpeg = undefined
  }
  const opening: Promise<void>[] = []
  if (h264 && !v.h264)
    opening.push(
      openStream(s, v, 'h264').catch((e: unknown) => {
        if (e instanceof Stale || s.video !== v) throw new Stale()
        v.log(`could not receive iOS H.264, using JPEG (${errorKind(e)})`)
        v.h264Path = undefined
        return openVideo(s, v)
      }),
    )
  if (jpeg && !v.jpeg) opening.push(openStream(s, v, 'jpeg'))
  await Promise.all(opening)
}

/** When a screen attached or left and the needed video changed. With no video to receive, it is disconnected. */
export function syncVideo(s: Session): void {
  const v = s.video
  // While starting, startIos chooses.
  if (!v || !s.ios) return
  openVideo(s, v).catch((e: unknown) => {
    if (!(e instanceof Stale)) v.lost()
  })
}

/** Attaches to H.264 anew. serve-sim gives a new connection its config and a keyframe right away. */
export function refresh(s: Session): void {
  const v = s.video
  // A connection still waiting for its first piece will get a keyframe soon.
  if (!s.ios || !v?.h264 || !v.moving) return
  v.h264()
  v.h264 = undefined
  syncVideo(s)
}

/** Lets a screen that dropped pieces draw again. A screen that keeps falling behind is switched to JPEG, which sends only the latest image. */
export function resync(s: Session, q: ViewerQueue): void {
  if (q.jpeg || !s.video?.h264Path) return
  const now = Date.now()
  q.asks = q.asks.filter((at) => now - at < RESYNC_WINDOW_MS)
  q.asks.push(now)
  if (q.asks.length > RESYNC_LIMIT) want(s, q, 'jpeg')
  else refresh(s)
}

/** One serve-sim video connection. Done once the response arrives; it handles later disconnects itself. */
async function openStream(s: Session, v: IosVideo, kind: 'h264' | 'jpeg'): Promise<void> {
  const gen = s.gen
  const closers: Closer[] = []
  let open = true
  const close = () => {
    open = false
    for (const c of closers.splice(0).reverse()) c()
  }
  v[kind] = close
  if (kind === 'h264') v.moving = false
  const own = <T extends { destroy(): unknown }>(thing: T): T => {
    if (!open) {
      thing.destroy()
      throw new Stale()
    }
    closers.push(() => thing.destroy())
    return thing
  }
  const ended = () => {
    if (!open) return
    close()
    v[kind] = undefined
    // If only H.264 dropped, try to continue with JPEG. If the device is off, that will not open either, and it counts as disconnected.
    if (kind === 'jpeg' || v.tunnel.closed) return v.lost()
    v.h264Path = undefined
    syncVideo(s)
  }
  try {
    const sock = own(await v.tunnel.open(v.port))
    const req = own(
      httpRequest({
        host: '127.0.0.1',
        port: v.port,
        path: kind === 'h264' ? v.h264Path! : v.jpegPath,
        createConnection: () => sock as never,
      }),
    )
    const res = own(
      await withTimeout(
        new Promise<IncomingMessage>((ok, fail) => {
          req.once('response', ok)
          req.on('error', fail)
          req.end()
        }),
      ),
    )
    const boundary = /boundary="?([^";]+)"?/i.exec(res.headers['content-type'] ?? '')?.[1]
    if (res.statusCode !== 200 || (kind === 'jpeg') !== (boundary !== undefined)) throw new DeviceError('stream_failed')
    let read: (chunk: Buffer) => void
    if (boundary !== undefined) {
      const parser = new MjpegParser(boundary, (jpeg) => open && onJpeg(s, gen, jpeg))
      read = (c) => parser.push(c)
    } else read = serveSimVideoReader((p) => open && onServeSimVideo(s, gen, v, p))
    res.on('data', (c: Buffer) => {
      if (!open) return
      try {
        read(c)
      } catch (e) {
        v.log(`could not read iOS video: ${kind} (${errorKind(e)})`)
        ended()
      }
    })
    for (const end of ['end', 'close', 'error']) res.once(end, ended)
  } catch (e) {
    if (!open) throw new Stale()
    close()
    v[kind] = undefined
    throw e
  }
}

/** H.264 stopped while the device is on. Reattach once; if it still does not arrive, receive JPEG. */
export function revive(s: Session): void {
  const v = s.video
  if (!v?.h264) return
  if (v.moving) return refresh(s)
  v.log('iOS H.264 is not arriving, using JPEG')
  v.h264Path = undefined
  syncVideo(s)
}

function onServeSimVideo(s: Session, gen: number, v: IosVideo, p: ServeSimVideoPacket): void {
  if (s.closed || gen !== s.gen) return
  v.moving = true
  s.lastFrameAt = Date.now()
  if (p.size) resize(s, p.size)
  // Keep the same time from appearing twice.
  v.ptsMs = Math.max(Date.now(), v.ptsMs + 0.1)
  pushH264(s, p.kind, s.size ?? { width: 0, height: 0 }, v.ptsMs, p.data)
}

/** Bounds one step of the iOS start by IOS_START_TIMEOUT_MS. Beyond it, open_failed. */
export function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_ok, fail) => {
    timer = setTimeout(() => fail(new DeviceError('open_failed')), IOS_START_TIMEOUT_MS)
  })
  return Promise.race([p, limit]).finally(() => clearTimeout(timer))
}
