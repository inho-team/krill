import { AwakeSetting, type ApiError, type AwakeAnswer, type AwakeState } from '@pitter/protocol'
import type { Hono } from 'hono'

/** Sleep prevention on this computer. Handed over by the desktop app. */
export type Awake = { get(): AwakeState; set(s: AwakeSetting): AwakeState }

/** Lets a phone see and change sleep prevention on the computer running the server. */
export function mountAwakeRoutes(app: Hono, awake: Awake | undefined): void {
  app.get('/api/v1/awake', (c) =>
    c.json((awake ? { supported: true, ...awake.get() } : { supported: false }) satisfies AwakeAnswer),
  )
  app.put('/api/v1/awake', async (c) => {
    if (!awake)
      return c.json({ code: 'not_found', message: 'This server cannot prevent sleep.' } satisfies ApiError, 404)
    const body = AwakeSetting.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json({ code: 'bad_request', message: 'mode and screen are required.' } satisfies ApiError, 400)
    return c.json({ supported: true, ...awake.set(body.data) } satisfies AwakeAnswer)
  })
}
