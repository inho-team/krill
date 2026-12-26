import { DeviceInput, type DeviceCopied } from '@pitter/protocol'
import type { WebSocket } from 'ws'
import { clientMessage, DeviceSessionNotFound } from './device-errors.js'
import type { DeviceViewer } from './device-session.js'
import type { DeviceService } from './devices.js'

/** Close code when there is no session. ws.ts closes with 4401 when the device is revoked. */
export const DEVICE_WS_UNKNOWN_SESSION = 4404

/**
 * One /api/v1/device-ws?session=<id>[&h264=1] connection. Server→screen: state (text JSON) and frames (binary);
 * screen→server: DeviceInput (text JSON). ws.ts checks authentication and Origin first.
 */
export function deviceSocket(
  ws: WebSocket,
  devices: DeviceService,
  sessionId: string | null,
  isRevoked: () => boolean,
  /** For a registered phone, does not send text copied on the device. */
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
  // For an input error, leave the session state as is and report it with just a code.
  // The text is fixed per code (raw orca and adb text may contain a serial).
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
