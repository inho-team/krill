import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CliConnection,
  CliTicketCreate,
  CliTicketUpdate,
  parseTicketKey,
  TICKET_STATUSES,
  ticketKey,
  type ApiError,
  type CliTicket,
  type Ticket,
} from '@krill/protocol'
import { Hono, type Context } from 'hono'
import type * as z from 'zod'
import { ko } from 'zod/locales'
import { sameToken, toApiError } from './http.js'
import type { TeamsService } from './teams.js'
import type { TicketsService } from './tickets.js'

export const CLI_FILE = 'cli.json'

/** 명령이 읽을 접속 정보를 쓴다(0600). 임시 파일을 바꿔 넣어 반쯤 쓴 파일이 보이지 않게 한다. */
export function writeCliConnection(dataDir: string, c: CliConnection): void {
  const tmp = join(dataDir, `${CLI_FILE}.${process.pid}.tmp`)
  rmSync(tmp, { force: true })
  writeFileSync(tmp, JSON.stringify(c), { mode: 0o600, flag: 'wx' })
  renameSync(tmp, join(dataDir, CLI_FILE))
}

/** 끌 때 지운다. 그 사이 다른 서버가 다시 썼으면 그대로 둔다. */
export function removeCliConnection(dataDir: string, token: string): void {
  const file = join(dataDir, CLI_FILE)
  try {
    if (CliConnection.parse(JSON.parse(readFileSync(file, 'utf8'))).token === token) rmSync(file)
  } catch {
    // 이미 없거나 이 서버가 쓴 파일이 아니다.
  }
}

/**
 * krill 명령 전용 경로. 로컬 서버에만 붙이고 화면 API와 토큰을 나눈다.
 * 티켓 조회·생성·상태와 링크 수정만 된다(삭제 없음).
 */
export function mountCliRoutes(
  app: Hono,
  { token, tickets, teams }: { token: string; tickets: TicketsService; teams: TeamsService },
): void {
  const cli = new Hono()
  const fail = (c: Context, status: 400 | 401 | 404, code: ApiError['code'], message: string) =>
    c.json({ code, message } satisfies ApiError, status)
  const view = (t: Ticket): CliTicket => ({
    key: ticketKey(t),
    title: t.title,
    body: t.body,
    tag: t.tag,
    status: t.status,
    assignee: teams.snapshot().members.find((m) => m.id === t.assigneeId)?.name ?? null,
    link: t.link,
    updatedAt: t.updatedAt,
  })
  const all = () => tickets.snapshot().tickets.sort((a, b) => a.number - b.number)
  // 이유를 명령이 그대로 보여 주므로 한국어로 만든다.
  const error = ko().localeError
  const body = async <T>(c: Context, schema: z.ZodType<T>) =>
    schema.safeParse(await c.req.json().catch(() => null), { error })
  const why = (e: z.ZodError) => e.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' ')).join('; ')

  cli.use('*', async (c, next) => {
    const h = c.req.header('authorization')
    if (!sameToken(h?.startsWith('Bearer ') ? h.slice(7) : undefined, token))
      return fail(c, 401, 'unauthorized', '인증이 필요하다. krill 앱을 다시 켠다.')
    await next()
  })
  cli.get('/tickets', (c) => {
    const status = c.req.query('status')
    if (status !== undefined && !TICKET_STATUSES.some((s) => s === status))
      return fail(c, 400, 'bad_request', `모르는 상태: ${status}`)
    return c.json({
      tickets: all()
        .filter((t) => !status || t.status === status)
        .map(view),
    })
  })
  cli.post('/tickets', async (c) => {
    const input = await body(c, CliTicketCreate)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    tickets.create(input.data)
    // 번호는 늘기만 하므로 방금 만든 티켓이 마지막이다.
    return c.json({ ticket: view(all().at(-1)!) })
  })
  cli.on(['GET', 'PATCH'], '/tickets/:key', async (c) => {
    const n = parseTicketKey(c.req.param('key'))
    if (n === undefined) return fail(c, 400, 'bad_request', '티켓 키가 아니다.')
    const find = () => all().find((t) => t.number === n)
    const found = find()
    if (!found) return fail(c, 404, 'not_found', `${ticketKey({ number: n })} 티켓이 없다.`)
    if (c.req.method === 'GET') return c.json({ ticket: view(found) })
    const patch = await body(c, CliTicketUpdate)
    if (!patch.success) return fail(c, 400, 'bad_request', why(patch.error))
    tickets.patch(found.id, patch.data)
    return c.json({ ticket: view(find()!) })
  })
  cli.all('*', (c) => fail(c, 404, 'not_found', '모르는 명령 경로다.'))
  cli.onError((e, c) => {
    const { status, body: b } = toApiError(e)
    return c.json(b, status)
  })
  app.route('/cli/v1', cli)
}
