import { CLOSE } from '@pitter/daemon/protocol'
import { SCREEN_CLOSE, ScreenInput } from '@pitter/protocol'
import type { RawData, WebSocket } from 'ws'

const PING_MS = 5000
/** 이만큼 잇달아 답이 없으면 끊긴 것으로 본다. */
const MAX_MISSED = 2

/**
 * /api/v1/screen-ws?host=<id> 한 연결을 데몬의 화면 연결 하나와 잇는다. 프레임, 상태, 입력, ack를 고치거나
 * 골라 버리지 않는다. 밀린 화면은 데몬이 ack를 보고 멈춘다. 인증·Origin 확인은 ws.ts가 먼저 한다.
 */
export function screenSocket(
  ws: WebSocket,
  open: () => WebSocket | undefined,
  isRevoked: () => boolean,
  pingMs = PING_MS,
): void {
  // 너무 큰 메시지 같은 오류 뒤에는 close가 온다.
  ws.on('error', () => undefined)
  const daemon = open()
  if (!daemon) return ws.close(SCREEN_CLOSE.unavailable)
  const usable = () => ws.readyState === ws.OPEN && !isRevoked()

  let missed = 0
  for (const heard of ['pong', 'message']) ws.on(heard, () => (missed = 0))
  // 데몬이 재는 것은 이 서버까지다. 말없이 사라진 웹을 여기서 끊어야 눌린 키가 떼어진다.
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
    // 모양이 다른 입력은 버린다. 누른 글자가 섞여 있을 수 있어 기록하지 않는다.
    if (isInput(text)) daemon.send(text)
  })

  /** 데몬이 보내는 글은 상태뿐이다. */
  let status: RawData | undefined
  let refused: number | undefined
  daemon.on('message', (data, binary) => {
    if (!binary) status = data
    if (usable()) ws.send(data, { binary })
  })
  // 브라우저는 ping을 볼 수 없다. 웹은 되풀이해 오는 상태로 데몬까지 살아 있는지 안다.
  daemon.on('ping', () => {
    if (status && usable()) ws.send(status, { binary: false })
  })
  // 이 이벤트를 받으면 ws가 스스로 끊지 않는다. 끊으면 close가 온다.
  daemon.on('unexpected-response', (_req, res) => {
    refused = res.statusCode
    daemon.terminate()
  })
  // 이유는 close에서 정한다. 오류 글에는 주소가 들어 있다.
  daemon.on('error', () => undefined)
  daemon.once('close', (code) => ws.close(closeCode(refused ?? code)))
}

/** 데몬이 접속을 거절한 HTTP 상태나 닫은 코드를 웹에 보낼 코드로 바꾼다. */
function closeCode(why: number): number {
  if (why === 403 || why === SCREEN_CLOSE.disabled) return SCREEN_CLOSE.disabled
  // 데몬의 4401은 이 서버의 등록이 풀린 것이다. 그대로 넘기면 폰이 자기 등록이 풀린 것으로 안다.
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
