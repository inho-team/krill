import { request as httpRequest, type IncomingMessage } from 'node:http'
import { serveSimVideoReader, type ServeSimVideoPacket } from '@pitter/orca-client'
import { DeviceError, errorKind } from './device-errors.js'
import { flush, onJpeg, pushH264, resize } from './device-frames.js'
import { Stale, type Closer, type IosVideo, type Session, type ViewerQueue } from './device-session.js'
import { MjpegParser } from './mjpeg.js'

/** iOS 화면 응답·입력 연결을 기다리는 한도(ms). */
export const IOS_START_TIMEOUT_MS = 10_000
/** 한 화면이 이 시간 안에 키프레임을 이만큼 넘게 다시 달라고 하면 H.264를 따라가지 못하는 것이다(orca와 같다). */
const RESYNC_WINDOW_MS = 10_000
const RESYNC_LIMIT = 3

/** 화면이 받을 영상을 고른다. Android 영상은 키프레임이 자주 오고 JPEG가 없어 그대로 둔다. */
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

/** 지금 화면들이 그릴 수 있는 영상을 연다. 필요 없어진 연결은 닫는다. H.264가 안 되면 JPEG로 바꾼다. */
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
        v.log(`iOS H.264를 받지 못해 JPEG로 받음(${errorKind(e)})`)
        v.h264Path = undefined
        return openVideo(s, v)
      }),
    )
  if (jpeg && !v.jpeg) opening.push(openStream(s, v, 'jpeg'))
  await Promise.all(opening)
}

/** 화면이 붙거나 떠나 필요한 영상이 달라졌을 때. 받을 영상이 없으면 끊긴 것이다. */
export function syncVideo(s: Session): void {
  const v = s.video
  // 시작하는 중이면 startIos가 고른다.
  if (!v || !s.ios) return
  openVideo(s, v).catch((e: unknown) => {
    if (!(e instanceof Stale)) v.lost()
  })
}

/** H.264에 새로 붙는다. serve-sim은 새 연결에 설정과 키프레임을 바로 준다. */
export function refresh(s: Session): void {
  const v = s.video
  // 아직 첫 조각을 기다리는 연결이면 곧 키프레임이 온다.
  if (!s.ios || !v?.h264 || !v.moving) return
  v.h264()
  v.h264 = undefined
  syncVideo(s)
}

/** 조각을 버린 화면이 다시 그릴 수 있게 한다. 자꾸 밀리는 화면은 최신 그림만 보내는 JPEG로 바꾼다. */
export function resync(s: Session, q: ViewerQueue): void {
  if (q.jpeg || !s.video?.h264Path) return
  const now = Date.now()
  q.asks = q.asks.filter((at) => now - at < RESYNC_WINDOW_MS)
  q.asks.push(now)
  if (q.asks.length > RESYNC_LIMIT) want(s, q, 'jpeg')
  else refresh(s)
}

/** serve-sim의 영상 연결 하나. 응답을 받으면 끝나고, 그 뒤의 끊김은 스스로 처리한다. */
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
    // H.264만 끊겼으면 JPEG로 이어 본다. 기기가 꺼졌으면 그것도 열리지 않아 끊긴 것이 된다.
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
        v.log(`iOS 영상을 읽지 못함: ${kind} (${errorKind(e)})`)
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

/** 켜진 기기에서 H.264가 멈췄다. 한 번 새로 붙어 보고, 그래도 오지 않으면 JPEG로 받는다. */
export function revive(s: Session): void {
  const v = s.video
  if (!v?.h264) return
  if (v.moving) return refresh(s)
  v.log('iOS H.264가 오지 않아 JPEG로 받음')
  v.h264Path = undefined
  syncVideo(s)
}

function onServeSimVideo(s: Session, gen: number, v: IosVideo, p: ServeSimVideoPacket): void {
  if (s.closed || gen !== s.gen) return
  v.moving = true
  s.lastFrameAt = Date.now()
  if (p.size) resize(s, p.size)
  // 같은 시각이 두 번 나오지 않게 한다.
  v.ptsMs = Math.max(Date.now(), v.ptsMs + 0.1)
  pushH264(s, p.kind, s.size ?? { width: 0, height: 0 }, v.ptsMs, p.data)
}

/** iOS 시작의 한 단계를 IOS_START_TIMEOUT_MS로 묶는다. 넘으면 open_failed. */
export function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_ok, fail) => {
    timer = setTimeout(() => fail(new DeviceError('open_failed')), IOS_START_TIMEOUT_MS)
  })
  return Promise.race([p, limit]).finally(() => clearTimeout(timer))
}
