import {
  BROWSER_WAIT_MAX,
  CliBrowserAct,
  CliBrowserCreate,
  CliBrowserFinish,
  CliBrowserHandoff,
  CliBrowserLogin,
  type ApiError,
  type CliBrowserRun,
} from '@pitter/protocol'
import type { Hono } from 'hono'
import type { BrowserAgents } from './browser-agent.js'
import { read, reply } from './browser-cli-reply.js'

/** Interval for sending blank lines so that idle connections are not cut midway. */
const BEAT_MS = 15_000

/** Routes that `pitter browser` calls. Attached to an app that has already checked the command token. */
export function mountBrowserCliRoutes(cli: Hono, agents: BrowserAgents): void {
  cli.get('/browser/spaces', (c) =>
    reply(c, () => ({ spaces: agents.list({ ticket: c.req.query('ticket'), me: c.req.query('me') }) })),
  )
  cli.post('/browser/spaces', (c) => read(c, CliBrowserCreate, (v) => ({ space: agents.create(v) })))
  cli.post('/browser/spaces/:id/finish', (c) =>
    read(c, CliBrowserFinish, async ({ keep }) => {
      await (keep ? agents.keep(c.req.param('id')) : agents.end(c.req.param('id')))
      return { ok: true }
    }),
  )
  // There are no routes here for approving or giving back. That happens only on the Pitter screen.
  cli.post('/browser/spaces/:id/login', (c) =>
    read(c, CliBrowserLogin, (v) => ({ space: agents.login(c.req.param('id'), v.site) })),
  )
  cli.post('/browser/spaces/:id/handoff', (c) =>
    read(c, CliBrowserHandoff, (v) => ({ space: agents.handoff(c.req.param('id'), v.reason) })),
  )
  cli.get('/browser/spaces/:id/wait', (c) => {
    const s = Number(c.req.query('timeout'))
    if (!Number.isInteger(s) || s < 0 || s > BROWSER_WAIT_MAX)
      return c.json(
        { code: 'bad_request', message: `timeout must be 0 to ${BROWSER_WAIT_MAX} seconds.` } satisfies ApiError,
        400,
      )
    return reply(c, () => agents.wait(c.req.param('id'), s * 1000, c.req.raw.signal))
  })
  // The run lasts as long as the connection. Even if the command is killed, the space does not stay locked.
  cli.post('/browser/spaces/:id/runs', async (c) => {
    let run
    try {
      run = agents.start(c.req.param('id'))
    } catch (e) {
      return reply(c, () => Promise.reject(e))
    }
    const { id, end } = run
    const first: CliBrowserRun = { runId: id, space: agents.space(run.spaceId) }
    let beat: NodeJS.Timeout | undefined
    const stop = () => {
      clearInterval(beat)
      end()
    }
    const text = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start: (out) => {
        out.enqueue(text.encode(`${JSON.stringify(first)}\n`))
        beat = setInterval(() => out.enqueue(text.encode('\n')), BEAT_MS)
      },
      cancel: stop,
    })
    c.req.raw.signal.addEventListener('abort', stop)
    return c.body(body, 200, { 'content-type': 'application/x-ndjson' })
  })
  cli.post('/browser/runs/:runId/actions', (c) => read(c, CliBrowserAct, (v) => agents.act(c.req.param('runId'), v)))
}
