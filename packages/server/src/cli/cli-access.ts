import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CLI_READ_MAX,
  CLI_SESSION_STATUSES,
  CLI_TERMINAL_READ_MAX,
  CLI_WAIT_SLICE_MS,
  CliConnection,
  CliHere,
  CliSend,
  CliSessionClose,
  CliSessionStop,
  CliStart,
  CliTaskRetry,
  CliTaskSend,
  CliTaskStart,
  CliTerminalCreate,
  CliTerminalSend,
  CliTicketCreate,
  CliTicketUpdate,
  parseTicketKey,
  TICKET_STATUSES,
  ticketKey,
  type ApiError,
  type CliTicket,
  type Ticket,
} from '@pitter/protocol'
import { Hono, type Context } from 'hono'
import * as z from 'zod'
import { ko } from 'zod/locales'
import { mountToolCliRoutes, type BotOf, type BotTools } from '../channels/bot-tools.js'
import type { BrowserAgents } from '../browser/browser-agent.js'
import { mountBrowserCliRoutes } from '../browser/browser-cli-routes.js'
import type { ComputerControl } from '../computer/computer-control.js'
import { mountComputerCliRoutes } from '../computer/computer-routes.js'
import type { CliCaller } from '../callers/cli-caller.js'
import { type CliLookup } from '../callers/cli-lookup.js'
import { LookupError } from '../shared/errors.js'
import { absolute } from '../callers/cli-paths.js'
import type { CliMessages } from '../callers/cli-messages.js'
import type { CliSessions } from '../tasks/cli-sessions.js'
import type { CliTasks } from '../tasks/cli-tasks.js'
import type { CliTerminals } from './cli-terminals.js'
import { toApiError } from '../shared/http.js'
import type { TeamsService } from '../teams/teams.js'
import type { TicketsService } from '../teams/tickets.js'
import { mountVideoCliRoutes } from '../video/video-routes.js'
import type { VideoService } from '../video/video.js'
import type { DesignChecks } from '../design/design-check.js'
import { mountDesignCliRoutes } from '../design/design-routes.js'
import type { Captures } from '../capture/captures.js'
import { mountCaptureCliRoutes } from '../capture/capture-routes.js'
import { mountSceneCliRoutes, type SceneCli } from '../scenes/scene-routes.js'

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

/** 명령 경로가 쓰는 서비스. */
export type CliServices = {
  tickets: TicketsService
  teams: TeamsService
  lookup: CliLookup
  messages: CliMessages
  sessions: CliSessions
  tasks: CliTasks
  terminals: CliTerminals
  browser: BrowserAgents
  computer: ComputerControl
  video: VideoService
  scenes: SceneCli
  design: DesignChecks
  capture: Captures
  /** 봇이 만든 도구. 부른 세션으로 봇을 찾는다. */
  tools?: { service: BotTools; botOf: BotOf }
}

/**
 * pitter 명령 전용 경로. 화면 API와 토큰을 나눈다. auth가 토큰으로 부른 기기를 정한다.
 * 티켓 조회·생성·상태와 링크 수정(삭제 없음), 기기·워크트리·세션 조회, 채팅 시작과 메시지, 멈추기와 닫기, 일 맡기기,
 * 터미널, 에이전트 브라우저 공간, 허용받은 앱 조작만 된다. 다른 기기에서는 설계(krill-cli-remote)의 권한 표를 따른다.
 */
export function createCliRoutes(
  {
    tickets,
    teams,
    lookup,
    messages,
    sessions,
    tasks,
    terminals,
    browser,
    computer,
    tools,
    video,
    scenes,
    design,
    capture,
  }: CliServices,
  auth: (token: string | undefined) => CliCaller | undefined,
): Hono {
  const cli = new Hono<{ Variables: { caller: CliCaller } }>()
  const fail = (c: Context, status: 400 | 401 | 403 | 404, code: ApiError['code'], message: string) =>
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
    const caller = auth(h?.startsWith('Bearer ') ? h.slice(7) : undefined)
    if (!caller) return fail(c, 401, 'unauthorized', '인증이 필요하다. Pitter 앱을 다시 켠다.')
    c.set('caller', caller)
    await next()
  })
  cli.use('/browser/*', async (c, next) => {
    if (!c.get('caller').local)
      return fail(c, 403, 'forbidden', '브라우저 명령은 Pitter 앱이 있는 컴퓨터에서만 쓸 수 있다.')
    await next()
  })
  // 영상 엔진은 이 컴퓨터의 파일을 읽고 쓴다.
  cli.use('/video/*', async (c, next) => {
    if (!c.get('caller').local)
      return fail(c, 403, 'forbidden', '영상 명령은 Pitter 앱이 있는 컴퓨터에서만 쓸 수 있다.')
    await next()
  })
  cli.use('/design/*', async (c, next) => {
    if (!c.get('caller').local)
      return fail(c, 403, 'forbidden', 'UI 검사 명령은 Pitter 앱이 있는 컴퓨터에서만 쓸 수 있다.')
    await next()
  })
  cli.use('/capture/*', async (c, next) => {
    if (!c.get('caller').local)
      return fail(c, 403, 'forbidden', 'Capture commands work only on the computer that runs the Pitter app.')
    await next()
  })
  // 다른 기기의 장면은 다음 단계에서 연다.
  for (const path of ['/scenes', '/scenes/*'])
    cli.use(path, async (c, next) => {
      if (!c.get('caller').local)
        return fail(c, 403, 'forbidden', '3D 장면 명령은 Pitter 앱이 있는 컴퓨터에서만 쓸 수 있다.')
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
    // 새 티켓은 돌려받은 목록의 맨 끝에 있다.
    return c.json({ ticket: view(tickets.create(input.data).tickets.at(-1)!) })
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
  cli.get('/hosts', (c) => c.json({ hosts: lookup.hosts(c.get('caller')) }))
  cli.get('/worktrees/current', async (c) => {
    const here = CliHere.safeParse(c.req.query())
    if (!here.success || !Object.values(here.data).every(absolute))
      return fail(c, 400, 'bad_request', '현재 폴더의 절대 경로가 필요하다.')
    return c.json({ worktree: await lookup.current(here.data, c.get('caller')) })
  })
  cli.get('/worktrees', async (c) =>
    c.json(await lookup.worktrees({ host: c.req.query('host'), repo: c.req.query('repo') })),
  )
  cli.get('/sessions', async (c) => {
    const given = c.req.query('status')
    const status = CLI_SESSION_STATUSES.find((s) => s === given)
    if (given !== undefined && !status) return fail(c, 400, 'bad_request', `모르는 상태: ${given}`)
    return c.json(
      await lookup.sessions(
        { host: c.req.query('host'), worktree: c.req.query('worktree'), status, me: c.req.query('me') },
        c.get('caller'),
      ),
    )
  })
  /** 닫힌 채팅이면 누가 닫았는지 함께 답한다. */
  const explained = <T>(id: string, work: Promise<T>) =>
    work.catch((e: unknown) => {
      throw sessions.explain(id, e)
    })
  cli.get('/sessions/:id', async (c) => {
    const id = c.req.param('id')
    const found = await explained(id, lookup.session(id, c.req.query('host'), c.req.query('me'), c.get('caller')))
    return c.json({ ...found, marks: sessions.marks(id) })
  })
  cli.post('/sessions', async (c) => {
    const input = await body(c, CliStart)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ sent: await messages.start(input.data, c.get('caller')) })
  })
  cli.post('/sessions/:id/messages', async (c) => {
    const input = await body(c, CliSend)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ sent: await messages.send(c.req.param('id'), input.data, c.get('caller')) })
  })
  cli.post('/sessions/:id/stop', async (c) => {
    const input = await body(c, CliSessionStop)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    const id = c.req.param('id')
    return c.json({ halt: await explained(id, sessions.stop(id, input.data, c.get('caller'))) })
  })
  cli.post('/sessions/:id/close', async (c) => {
    const input = await body(c, CliSessionClose)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    const id = c.req.param('id')
    return c.json({ halt: await explained(id, sessions.close(id, input.data, c.get('caller'))) })
  })
  const upTo = (max: number, s: string | undefined) => {
    const n = /^\d+$/.test(s ?? '') ? Number(s) : 0
    return n >= 1 && n <= max ? n : undefined
  }
  cli.get('/requests/:requestId/wait', async (c) => {
    const requestId = c.req.param('requestId')
    if (!z.uuid().safeParse(requestId).success) return fail(c, 400, 'bad_request', '요청 ID가 아니다.')
    const timeoutMs = upTo(CLI_WAIT_SLICE_MS, c.req.query('timeoutMs'))
    if (!timeoutMs) return fail(c, 400, 'bad_request', '대기 시간이 잘못됐다.')
    return c.json({ wait: await messages.wait({ requestId, timeoutMs, host: c.req.query('host') }) })
  })
  cli.get('/sessions/:id/entries', async (c) => {
    const limit = upTo(CLI_READ_MAX, c.req.query('limit'))
    if (!limit) return fail(c, 400, 'bad_request', '읽을 개수가 잘못됐다.')
    return c.json({ read: await messages.read(c.req.param('id'), { limit, host: c.req.query('host') }) })
  })
  const me = z.string().min(1).optional()
  cli.post('/tasks', async (c) => {
    const input = await body(c, CliTaskStart)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ started: await tasks.start(input.data, c.get('caller')) })
  })
  cli.get('/tasks', async (c) =>
    c.json({ tasks: await tasks.list({ all: c.req.query('all') === '1', me: c.req.query('me') }, c.get('caller')) }),
  )
  cli.get('/tasks/:id', (c) => c.json({ task: tasks.show(c.req.param('id')) }))
  cli.post('/tasks/:id/wait', async (c) => {
    const input = await body(c, z.object({ me, timeoutMs: z.int().min(1).max(CLI_WAIT_SLICE_MS) }).strict())
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json(await tasks.wait(c.req.param('id'), input.data, c.get('caller'), c.req.raw.signal))
  })
  cli.post('/tasks/:id/messages', async (c) => {
    const input = await body(c, CliTaskSend)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ task: await tasks.send(c.req.param('id'), input.data, c.get('caller')) })
  })
  cli.post('/tasks/:id/drop', async (c) => {
    const input = await body(c, z.object({ me }).strict())
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ task: await tasks.drop(c.req.param('id'), input.data, c.get('caller')) })
  })
  cli.post('/tasks/:id/stop', async (c) => {
    const input = await body(c, z.object({ me }).strict())
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json(await tasks.stop(c.req.param('id'), input.data, c.get('caller')))
  })
  cli.post('/tasks/:id/close', async (c) => {
    const input = await body(c, z.object({ me }).strict())
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ task: await tasks.close(c.req.param('id'), input.data, c.get('caller')) })
  })
  cli.post('/tasks/:id/retry', async (c) => {
    const input = await body(c, CliTaskRetry)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ started: await tasks.retry(c.req.param('id'), input.data, c.get('caller')) })
  })
  cli.get('/terminals', async (c) =>
    c.json(await terminals.list({ host: c.req.query('host'), worktree: c.req.query('worktree') })),
  )
  cli.post('/terminals', async (c) => {
    const input = await body(c, CliTerminalCreate)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ made: await terminals.create(input.data, c.get('caller')) })
  })
  cli.get('/terminals/:id/output', async (c) => {
    const limit = upTo(CLI_TERMINAL_READ_MAX, c.req.query('limit'))
    if (!limit) return fail(c, 400, 'bad_request', '읽을 줄 수가 잘못됐다.')
    const screen = c.req.query('screen') === '1'
    return c.json({
      output: await terminals.read(c.req.param('id'), { limit, screen, host: c.req.query('host') }, c.get('caller')),
    })
  })
  cli.post('/terminals/:id/input', async (c) => {
    const input = await body(c, CliTerminalSend)
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    await terminals.send(c.req.param('id'), input.data, c.get('caller'))
    return c.json({ ok: true })
  })
  cli.post('/terminals/:id/close', async (c) => {
    const input = await body(c, z.object({ host: z.string().min(1).optional() }).strict())
    if (!input.success) return fail(c, 400, 'bad_request', why(input.error))
    return c.json({ closed: await terminals.close(c.req.param('id'), input.data.host, c.get('caller')) })
  })
  if (tools) mountToolCliRoutes(cli, tools.service, tools.botOf)
  mountBrowserCliRoutes(cli as unknown as Hono, browser)
  mountComputerCliRoutes(cli as unknown as Hono, computer)
  mountVideoCliRoutes(cli as unknown as Hono, video)
  mountSceneCliRoutes(cli as unknown as Hono, scenes)
  mountDesignCliRoutes(cli as unknown as Hono, design)
  mountCaptureCliRoutes(cli as unknown as Hono, capture)
  cli.all('*', (c) => fail(c, 404, 'not_found', '모르는 명령 경로다.'))
  cli.onError((e, c) => {
    if (e instanceof LookupError) {
      const code = {
        400: 'bad_request',
        403: 'forbidden',
        404: 'not_found',
        502: 'orca_error',
        504: 'outcome_unknown',
      } as const
      return c.json({ code: code[e.status], message: e.message } satisfies ApiError, e.status)
    }
    const { status, body: b } = toApiError(e)
    return c.json(b, status)
  })
  return cli as unknown as Hono
}
