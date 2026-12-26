import { CLOSE } from '@pitter/daemon/protocol'
import { SCREEN_CLOSE, ScreenInput } from '@pitter/protocol'
import type { RawData, WebSocket } from 'ws'

const PING_MS = 5000
/** After this many missed answers in a row, treat it as disconnected. */
const MAX_MISSED = 2

/**
 * Joins one /api/v1/screen-ws?host=<id> connection to one screen connection of the daemon. Frames, state, input and acks are not altered
 * or selectively dropped. For a screen that falls behind, the daemon sees the acks and pauses. ws.ts checks authentication and Origin first.
 */
export function screenSocket(
  ws: WebSocket,
  open: () => WebSocket | undefined,
  isRevoked: () => boolean,
  pingMs = PING_MS,
): void {
  // A close follows errors such as an oversized message.
  ws.on('error', () => undefined)
  const daemon = open()
  if (!daemon) return ws.close(SCREEN_CLOSE.unavailable)
  const usable = () => ws.readyState === ws.OPEN && !isRevoked()

  let missed = 0
  for (const heard of ['pong', 'message']) ws.on(heard, () => (missed = 0))
  // The daemon measures only as far as this server. A web client that vanished silently must be cut here so that held keys are released.
  const pings = setInterval(() => {
    if (missed >= MAX_MISSED) return ws.terminate()
    missed++
    ws.ping()
  }, pingMs)
  ws.once('close', () => {
    clearInterval(pings)
    daemon.terminate()
  })
  ws.on('message', (raw, binary) => {
    if (binary || !usable() || daemon.readyState !== daemon.OPEN) return
    const text = String(raw)
    // Drop input of the wrong shape. It may contain typed characters, so it is not logged.
    if (isInput(text)) daemon.send(text)
  })

  /** The only text the daemon sends is state. */
  let status: RawData | undefined
  let refused: number | undefined
  daemon.on('message', (data, binary) => {
    if (!binary) status = data
    if (usable()) ws.send(data, { binary })
  })
  // Browsers cannot see pings. The web knows from the repeated state that everything up to the daemon is alive.
  daemon.on('ping', () => {
    if (status && usable()) ws.send(status, { binary: false })
  })
  // When this event is handled, ws does not disconnect by itself. Disconnecting brings a close.
  daemon.on('unexpected-response', (_req, res) => {
    refused = res.statusCode
    daemon.terminate()
  })
  // The reason is decided at close. The error text contains the address.
  daemon.on('error', () => undefined)
  daemon.once('close', (code) => ws.close(closeCode(refused ?? code)))
}

/** Turns the HTTP status with which the daemon refused, or its close code, into the code sent to the web. */
function closeCode(why: number): number {
  if (why === 403 || why === SCREEN_CLOSE.disabled) return SCREEN_CLOSE.disabled
  // 4401 from the daemon means this server's registration was revoked. Passed on as is, the phone would think its own registration was revoked.
  if (why === 401 || why === 404 || why === CLOSE.revoked) return SCREEN_CLOSE.unavailable
  return SCREEN_CLOSE.retry
}

function isInput(text: string): boolean {
  try {
    return ScreenInput.safeParse(JSON.parse(text)).success
  } catch {
    return false
  }
}
