import { DeviceInput, type DeviceCopied } from '@pitter/protocol'
import type { WebSocket } from 'ws'
import { clientMessage, DeviceSessionNotFound } from './device-errors.js'
import type { DeviceViewer } from './device-session.js'
import type { DeviceService } from './devices.js'

/** 세션이 없을 때의 닫기 코드. 기기 해제는 ws.ts가 4401로 닫는다. */
export const DEVICE_WS_UNKNOWN_SESSION = 4404

/**
 * /api/v1/device-ws?session=<id>[&h264=1] 한 연결. 서버→화면: 상태(텍스트 JSON)와 프레임(바이너리),
 * 화면→서버: DeviceInput(텍스트 JSON). 인증·Origin 확인은 ws.ts가 먼저 한다.
 */
export function deviceSocket(
  ws: WebSocket,
  devices: DeviceService,
  sessionId: string | null,
  isRevoked: () => boolean,
  /** 등록한 폰이면 기기에서 복사한 글을 보내지 않는다. */
  phone: boolean,
  h264: boolean,
): void {
  const open = () => ws.readyState === ws.OPEN && !isRevoked()
  const viewer: DeviceViewer = {
    status: (s) => {
      if (open()) ws.send(JSON.stringify(s))
    },
    frame: (b) => {
      if (open()) ws.send(b, { binary: true })
    },
    copied: (text) => {
      if (!phone && open()) ws.send(JSON.stringify({ type: 'copied', text } satisfies DeviceCopied))
    },
    bufferedAmount: () => ws.bufferedAmount,
    h264,
  }
  let detach: () => void
  try {
    if (!sessionId) throw new DeviceSessionNotFound()
    detach = devices.attachViewer(sessionId, viewer)
  } catch (e) {
    if (!(e instanceof DeviceSessionNotFound)) throw e
    ws.close(DEVICE_WS_UNKNOWN_SESSION, 'unknown session')
    return
  }
  const id = sessionId
  // 입력 오류는 세션 상태는 그대로 두고 code만 붙여 알린다.
  // 문구는 코드별 고정 문구다(orca·adb 원문에는 serial이 섞일 수 있다).
  const complain = (code: 'bad_input' | 'input_failed') => {
    const st = devices.status(id)
    if (st) viewer.status({ ...st, code, message: clientMessage(code) })
  }
  ws.on('message', (raw, binary) => {
    if (!open()) return
    if (binary) return complain('bad_input')
    let m: DeviceInput
    try {
      const r = DeviceInput.safeParse(JSON.parse(String(raw)))
      if (!r.success) return complain('bad_input')
      m = r.data
    } catch {
      return complain('bad_input')
    }
    if (m.type === 'video') return devices.want(id, viewer, m.want)
    devices.input(id, m).catch((e: unknown) => {
      if (e instanceof DeviceSessionNotFound) return ws.close(DEVICE_WS_UNKNOWN_SESSION, 'unknown session')
      complain('input_failed')
    })
  })
  ws.once('close', () => detach())
}
