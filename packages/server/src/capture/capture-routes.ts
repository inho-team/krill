import { CAPTURE_MENUS, CAPTURE_SIZE, CliCaptureShot, type ApiError } from '@pitter/protocol'
import type { Hono } from 'hono'
import { read, reply } from '../browser/browser-cli-reply.js'
import type { Captures } from './captures.js'

/** Routes for `pitter capture`. Killing the command closes the connection and stops the capture. */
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
        { code: 'bad_request', message: `Choose a menu: ${CAPTURE_MENUS.join(', ')}.` } satisfies ApiError,
        400,
      )
    return reply(c, () => ({ menu: captures.menu(which, c.req.query('lang') === 'en' ? 'en' : 'ko') }))
  })
}
