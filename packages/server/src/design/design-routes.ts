import { CliDesignCheck } from '@pitter/protocol'
import type { Hono } from 'hono'
import { read } from '../browser/browser-cli-reply.js'
import type { DesignChecks } from './design-check.js'

/** `pitter design`이 부르는 경로. 명령이 꺼지면 연결이 끊기고 검사도 멈춘다. */
export function mountDesignCliRoutes(cli: Hono, checks: DesignChecks): void {
  cli.post('/design/check', (c) => read(c, CliDesignCheck, (q) => checks.check(q, c.req.raw.signal)))
}
