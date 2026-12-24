import { decodeDeviceFrame, type ScreenInput, type ScreenStatus } from '@pitter/protocol'
import type { ScreenConnection, ScreenHandlers } from '../api/client.js'
import type { DeviceImage, DeviceStreamDeps } from '../device/device-stream.js'
import { createH264Player } from '../device/h264-player.js'

/** 데몬의 ping(5초)마다 상태가 다시 온다. 두 번 놓치면 끊긴 것으로 본다. */
const ALIVE_MS = 12_000

export type ScreenLost = { code: number } | 'silent' | 'decode_failed'

export type ScreenSink = {
  status(s: ScreenStatus): void
  /** 그린 뒤 스트림이 그림을 닫는다. */
  draw(image: DeviceImage, width: number, height: number): void
  /** 더 볼 수 없다. 한 번만 부르고, 부르기 전에 스스로 닫는다. 쓰는 쪽이 닫은 것은 알리지 않는다. */
  lost(why: ScreenLost): void
}

export type ScreenStream = {
  send(input: ScreenInput): void
  /** 지금 디코더 안에 있는 그림은 낡았다. 나와도 ack만 하고 draw로 넘기지 않는다. */
  markStale(): void
  close(): void
}

/**
 * 화면 WS 한 연결: 재생, ack, 살아 있는지 확인. 주기 키프레임이 없어 프레임을 골라 버리지 않고,
 * 디코더가 망가지면 연결을 끝낸다(새 연결은 늘 설정과 키프레임부터 받는다).
 */
export function createScreenStream(opts: {
  connect(handlers: ScreenHandlers): ScreenConnection
  deps: DeviceStreamDeps
  sink: ScreenSink
  aliveMs?: number
}): ScreenStream {
  const { deps, sink, aliveMs = ALIVE_MS } = opts
  let closed = false
  let received = 0
  let acked = 0
  /** 앞으로 나올 그림 중 낡은 것의 수. 디코더는 넣은 차례대로 내보낸다. */
  let stale = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const player = createH264Player({
    deps,
    onImage: (image, width, height) => {
      if (stale > 0) stale--
      else sink.draw(image, width, height)
      ack()
    },
    onError: () => lose('decode_failed'),
  })

  /** 받은 프레임에서 아직 디코더 안에 있는 것을 뺀 수. 늘었을 때만 보낸다. */
  const ack = () => {
    const frames = received - player.decoding
    if (closed || frames <= acked) return
    acked = frames
    conn.send({ type: 'ack', frames })
  }
  const close = () => {
    closed = true
    clearTimeout(timer)
    conn.close()
    player.close()
  }
  const lose = (why: ScreenLost) => {
    if (closed) return
    close()
    sink.lost(why)
  }
  const heard = () => {
    clearTimeout(timer)
    timer = setTimeout(() => lose('silent'), aliveMs)
  }

  const conn = opts.connect({
    status: (s) => {
      if (closed) return
      heard()
      sink.status(s)
    },
    frame: (b) => {
      if (closed) return
      heard()
      let f: ReturnType<typeof decodeDeviceFrame>
      try {
        f = decodeDeviceFrame(b)
      } catch {
        return
      }
      if (f.kind === 2) {
        player.config(f.data)
        // 설정이 바뀌어 디코더를 비웠으면 안에 있던 그림은 나오지 않는다.
        stale = Math.min(stale, player.decoding)
      } else if (f.kind === 3 || f.kind === 4) {
        received++
        player.packet(f.kind === 3, f.data, f.ptsMs)
      }
      ack()
    },
    closed: (code) => lose({ code }),
  })
  heard()

  return {
    send: (input) => {
      if (!closed) conn.send(input)
    },
    markStale: () => {
      stale = player.decoding
    },
    close: () => {
      if (!closed) close()
    },
  }
}
