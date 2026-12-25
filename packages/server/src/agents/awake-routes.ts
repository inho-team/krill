import { AwakeSetting, type ApiError, type AwakeAnswer, type AwakeState } from '@pitter/protocol'
import type { Hono } from 'hono'

/** 이 컴퓨터의 잠자기 막기. 데스크톱 앱이 가진 것을 넘겨받는다. */
export type Awake = { get(): AwakeState; set(s: AwakeSetting): AwakeState }

/** 폰에서 서버가 도는 컴퓨터의 잠자기 막기를 보고 바꾼다. */
export function mountAwakeRoutes(app: Hono, awake: Awake | undefined): void {
  app.get('/api/v1/awake', (c) =>
    c.json((awake ? { supported: true, ...awake.get() } : { supported: false }) satisfies AwakeAnswer),
  )
  app.put('/api/v1/awake', async (c) => {
    if (!awake) return c.json({ code: 'not_found', message: '이 서버는 잠자기를 막지 못한다.' } satisfies ApiError, 404)
    const body = AwakeSetting.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: 'mode와 screen이 필요하다.' } satisfies ApiError, 400)
    return c.json({ supported: true, ...awake.set(body.data) } satisfies AwakeAnswer)
  })
}
