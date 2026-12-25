import {
  AssistantPatch,
  MemberInput,
  MemberPatch,
  TeamInput,
  TeamPatch,
  TicketInput,
  TicketPatch,
  type ApiError,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type * as z from 'zod'
import { toApiError } from '../shared/http.js'
import { TeamBadInput, TeamNotFound, type TeamsService } from './teams.js'
import type { TicketsService } from './tickets.js'

/** 팀·워크플로 경로가 함께 쓴다. 오류를 화면용 답으로 바꾼다. */
export const run = async (c: Context, fn: () => unknown) => {
  try {
    return c.json((await fn()) as object)
  } catch (e) {
    if (e instanceof TeamBadInput) return c.json({ code: 'bad_request', message: e.message } satisfies ApiError, 400)
    if (e instanceof TeamNotFound) return c.json({ code: 'not_found', message: e.message } satisfies ApiError, 404)
    const { status, body } = toApiError(e)
    return c.json(body, status)
  }
}
/** 요청 본문을 형식에 맞춰 읽는다. */
export const body = async <T>(c: Context, schema: z.ZodType<T>): Promise<T> => {
  const r = schema.safeParse(await c.req.json().catch(() => null))
  if (!r.success) throw new TeamBadInput(r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '))
  return r.data
}
export const id = (c: Context) => c.req.param('id')!

/** 팀·팀원·티켓 REST. 모두 바뀐 뒤 전체 스냅샷을 돌려준다. 폰(기기 쿠키)도 쓴다. */
export function mountTeamsRoutes(app: Hono, teams: TeamsService, tickets: TicketsService): void {
  app.get('/api/v1/teams', (c) => run(c, () => teams.snapshot()))
  app.post('/api/v1/teams', async (c) => run(c, async () => teams.createTeam(await body(c, TeamInput))))
  app.patch('/api/v1/teams/:id', (c) => run(c, async () => teams.patchTeam(id(c), await body(c, TeamPatch))))
  app.delete('/api/v1/teams/:id', (c) => run(c, () => teams.deleteTeam(id(c))))
  app.post('/api/v1/members', (c) => run(c, async () => teams.createMember(await body(c, MemberInput))))
  app.patch('/api/v1/members/:id', (c) => run(c, async () => teams.patchMember(id(c), await body(c, MemberPatch))))
  app.delete('/api/v1/members/:id', (c) => run(c, () => teams.deleteMember(id(c))))
  app.patch('/api/v1/assistant', (c) => run(c, async () => teams.patchAssistant(await body(c, AssistantPatch))))
  app.post('/api/v1/assistant/new', (c) => run(c, () => teams.renewAssistant()))
  app.get('/api/v1/tickets', (c) => run(c, () => tickets.snapshot()))
  app.post('/api/v1/tickets', (c) => run(c, async () => tickets.create(await body(c, TicketInput))))
  app.patch('/api/v1/tickets/:id', (c) => run(c, async () => tickets.patch(id(c), await body(c, TicketPatch))))
  app.delete('/api/v1/tickets/:id', (c) => run(c, () => tickets.delete(id(c))))
}
