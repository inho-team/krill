import type { ScreenInput, ScreenStatus } from '@pitter/protocol'

/** 화면을 볼 수 없게 된 까닭. 닫기 코드는 서버가 준 것이다. */
export type PageLost = 'silent' | 'decode_failed'

/** 앱 → 화면 페이지 */
export type ToPage =
  /** 새 연결이 열렸다. 앞 연결의 그림과 디코더를 버린다. */
  | { type: 'open' }
  | { type: 'status'; status: ScreenStatus }
  /** 프레임 하나(base64). */
  | { type: 'frame'; data: string }
  /** 화면이 멈췄다. 디코더 안에 남은 그림은 낡았으니 그려도 세지 않는다. */
  | { type: 'stale' }
  /** 연결이 끝났다. 디코더를 닫는다. */
  | { type: 'close' }
  /** 손가락으로 조작해도 되는지. 꺼지면 눌린 것을 잊는다. */
  | { type: 'allow'; on: boolean }
  /** 확대를 풀고 화면 전체를 보인다. */
  | { type: 'fit' }

/** 화면 페이지 → 앱 */
export type FromPage =
  /** 페이지가 떴다. 다시 뜨면 또 온다. h264가 false면 이 폰은 화면을 풀 수 없다. */
  | { type: 'ready'; h264: boolean }
  /** 서버로 보낼 것(받은 프레임 수, 손가락 입력). */
  | { type: 'send'; input: ScreenInput }
  /** 이 연결의 그림을 그렸다. 크기가 바뀌면 또 온다. */
  | { type: 'drawn'; width: number; height: number }
  | { type: 'lost'; why: PageLost }
  /** 확대했는지. 맞춤 단추를 보일지 정한다. */
  | { type: 'zoom'; on: boolean }
