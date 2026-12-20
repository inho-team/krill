import { z } from 'zod'

/** 화면 보는 쪽이 맥미니 같은 기기에 보내는 입력. 좌표는 화면 크기에 대한 비율이다. */
export const ScreenInput = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('pointer'),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    /** 1 왼쪽, 2 오른쪽 */
    buttons: z.number().int().min(0).max(3),
    clicks: z.number().int().min(1).max(3),
  }),
  z.object({
    type: z.literal('wheel'),
    /** 픽셀 */
    dx: z.number().min(-2000).max(2000),
    dy: z.number().min(-2000).max(2000),
  }),
  z.object({
    type: z.literal('key'),
    /** `KeyboardEvent.code` */
    code: z.string().max(32),
    down: z.boolean(),
    /** 1 Shift, 2 Ctrl, 4 Alt, 8 Cmd */
    mods: z.number().int().min(0).max(15),
  }),
  z.object({ type: z.literal('text'), text: z.string().max(300) }),
  /** 눌린 키와 버튼을 모두 뗀다. */
  z.object({ type: z.literal('release') }),
  /** 이 연결에서 받은 프레임의 누적 수. 보내는 쪽이 밀림을 재는 데 쓴다. */
  z.object({ type: z.literal('ack'), frames: z.number().int().min(0) }),
])
export type ScreenInput = z.infer<typeof ScreenInput>

export const ScreenStatus = z.object({
  type: z.literal('status'),
  state: z.enum(['starting', 'live', 'error']),
  code: z.enum(['no_screen_permission', 'helper_failed']).optional(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  canControl: z.boolean().optional(),
})
export type ScreenStatus = z.infer<typeof ScreenStatus>

/**
 * 화면 연결을 닫는 코드. 데몬은 disabled만 쓴다.
 * disabled 화면 꺼짐, unavailable 볼 수 없음(데몬·등록·화면 모듈 없음), retry 잠깐 끊김(이것만 다시 시도한다).
 */
export const SCREEN_CLOSE = { disabled: 4403, unavailable: 4404, retry: 1012 } as const
