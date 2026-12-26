import { CliDesignCheck } from '@pitter/protocol'
import type { Hono } from 'hono'
import { read } from '../browser/browser-cli-reply.js'
import type { DesignChecks } from './design-check.js'

/** The route `pitter design` calls. If the command exits, the connection drops and the check stops too. */
export function mountDesignCliRoutes(cli: Hono, checks: DesignChecks): void {
  cli.post('/design/check', (c) => read(c, CliDesignCheck, (q) => checks.check(q, c.req.raw.signal)))
}
