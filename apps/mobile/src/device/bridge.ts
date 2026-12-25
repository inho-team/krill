import type { DeviceInput, DeviceStatus } from '@pitter/protocol'

/** 앱 → 기기 화면 페이지 */
export type ToPage =
  /** 새 연결이 열렸다. 앞 연결의 그림과 디코더를 버린다. jpeg: 서버가 JPEG로도 줄 수 있다(iOS). */
  | { type: 'open'; jpeg?: true }
  | { type: 'status'; status: DeviceStatus }
  /** 프레임 하나(base64). */
  | { type: 'frame'; data: string }
  /** 연결이 끝났다. 디코더를 닫는다. */
  | { type: 'close' }
  /** 손가락으로 조작해도 되는지. */
  | { type: 'allow'; on: boolean }
  /** 에이전트가 마지막으로 누른 자리(0..1). 브라우저 페이지에서만 쓴다. */
  | { type: 'point'; at: { x: number; y: number } | null }

/** 기기 화면 페이지 → 앱 */
export type FromPage =
  /** 페이지가 떴다. 다시 뜨면 또 온다. h264가 false면 이 폰은 Android 화면을 풀 수 없다. */
  | { type: 'ready'; h264: boolean }
  /** 손가락 입력. cancelled: 시스템 동작이 가로채 끝났다. */
  | { type: 'send'; input: DeviceInput; cancelled?: true }
  /** 이 연결의 그림을 그렸다. */
  | { type: 'drawn' }
  /** 페이지가 정한 상태(그림을 풀지 못했다는 것까지 든다). */
  | { type: 'status'; status: DeviceStatus }
  /** 상태를 바꾸지 않는 잠깐 알림(bad_input, input_failed). */
  | { type: 'notice'; code: string }
