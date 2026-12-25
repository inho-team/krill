import { BrowserScreenInput, type BrowserScreenMessage } from '@pitter/protocol'
import type { WebSocket } from 'ws'
import type { BrowserScreens } from './browser-screen.js'
import { BrowserError } from './browser-url.js'

/** 볼 수 없는 페이지일 때의 닫기 코드. 기기 해제는 ws.ts가 4401로 닫는다. */
export const BROWSER_WS_UNKNOWN_PAGE = 4404

/**
 * /api/v1/browser-ws?page=<id>[&cursor=1][&files=1] 한 연결. cursor는 커서가 닿으면 arrived로 답하는 화면,
 * files는 페이지가 달라는 파일을 올릴 수 있는 화면이라는 표다.
 * 서버→화면: 그림(기기 프레임)과 BrowserScreenMessage,
 * 화면→서버: BrowserScreenInput. 인증·Origin 확인은 ws.ts가 먼저 한다.
 */
export function browserSocket(
  ws: WebSocket,
  screens: BrowserScreens,
  pageId: string | null,
  isRevoked: () => boolean,
  arrives: boolean,
  /** 등록한 폰이면 그 ID. 빌린 내 탭을 볼 수 있다. */
  device?: string,
  /** 페이지가 달라는 파일을 올릴 수 있는 화면이다. */
  files = false,
): void {
  const open = () => ws.readyState === ws.OPEN && !isRevoked()
  const gone = () => ws.close(BROWSER_WS_UNKNOWN_PAGE, 'unknown page')
  let screen: ReturnType<BrowserScreens['attach']>
  try {
    const viewer = {
      frame: (b: Uint8Array) => void (open() && ws.send(b, { binary: true })),
      message: (m: BrowserScreenMessage) => void (open() && ws.send(JSON.stringify(m))),
      bufferedAmount: () => ws.bufferedAmount,
      gone,
      files,
      arrives,
    }
    screen = screens.attach(pageId ?? '', viewer, device)
  } catch (e) {
    if (!(e instanceof BrowserError)) throw e
    return gone()
  }
  ws.on('message', (raw, binary) => {
    if (binary || !open()) return
    let m: ReturnType<typeof BrowserScreenInput.safeParse>
    try {
      m = BrowserScreenInput.safeParse(JSON.parse(String(raw)))
    } catch {
      return
    }
    // 모양이 다른 입력은 버린다. 적은 글이 섞여 있을 수 있어 기록하지 않는다.
    if (m.success) screen.input(m.data)
  })
  ws.once('close', () => screen.close())
}
