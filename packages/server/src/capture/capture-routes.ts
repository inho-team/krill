import { CAPTURE_MENUS, CAPTURE_SIZE, CliCaptureShot, type ApiError } from '@pitter/protocol'
import type { Hono } from 'hono'
import { read, reply } from '../browser/browser-cli-reply.js'
import type { Captures } from './captures.js'

/** `pitter capture`가 부르는 경로. 명령이 꺼지면 연결이 끊기고 찍기도 멈춘다. */
export function mountCaptureCliRoutes(cli: Hono, captures: Captures): void {
  cli.get('/capture/screens', (c) =>
    reply(c, () => ({
      screens: captures.screens().map(({ id, name, size = CAPTURE_SIZE }) => ({ id, name, size })),
    })),
  )
  cli.post('/capture/shot', (c) => read(c, CliCaptureShot, (q) => captures.shot(q, c.req.raw.signal)))
  cli.get('/capture/menu/:which', (c) => {
    const which = CAPTURE_MENUS.find((m) => m === c.req.param('which'))
    if (!which)
      return c.json(
        { code: 'bad_request', message: `메뉴는 ${CAPTURE_MENUS.join(', ')} 가운데 고른다.` } satisfies ApiError,
        400,
      )
    return reply(c, () => ({ menu: captures.menu(which, c.req.query('lang') === 'en' ? 'en' : 'ko') }))
  })
}
