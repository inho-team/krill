import {
  MemberInput,
  MemberPatch,
  TeamInput,
  TeamPatch,
  TicketInput,
  TicketPatch,
  WorkflowInput,
  WorkflowScope,
  type ApiError,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type * as z from 'zod'
import { toApiError } from './http.js'
import { TeamBadInput, TeamNotFound, type TeamsService } from './teams.js'
import type { TicketsService } from './tickets.js'
import type { WorkflowsService } from './workflows.js'
import * as zod from 'zod'

/** 실행기(Task 3). 손 실행·사람 결정·취소. */
export type WorkflowRunner = {
  start(workflowId: string): void
  decide(runId: string, option: string): void
  cancel(runId: string): void
}

const Ensure = zod
  .object({ scope: WorkflowScope, ownerId: zod.string().min(1), process: WorkflowInput.optional() })
  .strict()
const On = zod.object({ on: zod.boolean() }).strict()
const Decide = zod.object({ option: zod.string().min(1).max(40) }).strict()

/** 팀·팀원·티켓·워크플로우 REST. 모두 바뀐 뒤 전체 스냅샷을 돌려준다. 폰(기기 쿠키)도 쓴다. */
export function mountTeamsRoutes(
  app: Hono,
  teams: TeamsService,
  tickets: TicketsService,
  workflows: WorkflowsService,
  runner: WorkflowRunner,
): void {
  const run = async (c: Context, fn: () => unknown) => {
    try {
      return c.json((await fn()) as object)
    } catch (e) {
      if (e instanceof TeamBadInput) return c.json({ code: 'bad_request', message: e.message } satisfies ApiError, 400)
      if (e instanceof TeamNotFound) return c.json({ code: 'not_found', message: e.message } satisfies ApiError, 404)
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  }
  const body = async <T>(c: Context, schema: z.ZodType<T>): Promise<T> => {
    const r = schema.safeParse(await c.req.json().catch(() => null))
    if (!r.success) throw new TeamBadInput(r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '))
    return r.data
  }
  const id = (c: Context) => c.req.param('id')!
  app.get('/api/v1/teams', (c) => run(c, () => teams.snapshot()))
  app.post('/api/v1/teams', async (c) => run(c, async () => teams.createTeam(await body(c, TeamInput))))
  app.patch('/api/v1/teams/:id', (c) => run(c, async () => teams.patchTeam(id(c), await body(c, TeamPatch))))
  app.delete('/api/v1/teams/:id', (c) => run(c, () => teams.deleteTeam(id(c))))
  app.post('/api/v1/members', (c) => run(c, async () => teams.createMember(await body(c, MemberInput))))
  app.patch('/api/v1/members/:id', (c) => run(c, async () => teams.patchMember(id(c), await body(c, MemberPatch))))
  app.delete('/api/v1/members/:id', (c) => run(c, () => teams.deleteMember(id(c))))
  app.get('/api/v1/tickets', (c) => run(c, () => tickets.snapshot()))
  app.post('/api/v1/tickets', (c) => run(c, async () => tickets.create(await body(c, TicketInput))))
  app.patch('/api/v1/tickets/:id', (c) => run(c, async () => tickets.patch(id(c), await body(c, TicketPatch))))
  app.delete('/api/v1/tickets/:id', (c) => run(c, () => tickets.delete(id(c))))
  app.get('/api/v1/workflows', (c) => run(c, () => workflows.snapshot()))
  app.post('/api/v1/workflows/ensure', (c) =>
    run(c, async () => {
      const e = await body(c, Ensure)
      return workflows.ensure(e.scope, e.ownerId, e.process)
    }),
  )
  app.put('/api/v1/workflows/:id', (c) => run(c, async () => workflows.save(id(c), await body(c, WorkflowInput))))
  app.post('/api/v1/workflows/:id/on', (c) => run(c, async () => workflows.setOn(id(c), (await body(c, On)).on)))
  app.delete('/api/v1/workflows/:id', (c) => run(c, () => workflows.delete(id(c))))
  app.post('/api/v1/workflows/:id/run', (c) =>
    run(c, () => {
      runner.start(id(c))
      return workflows.snapshot()
    }),
  )
  app.post('/api/v1/runs/:id/decide', (c) =>
    run(c, async () => {
      runner.decide(id(c), (await body(c, Decide)).option)
      return workflows.snapshot()
    }),
  )
  app.post('/api/v1/runs/:id/cancel', (c) =>
    run(c, () => {
      runner.cancel(id(c))
      return workflows.snapshot()
    }),
  )
}
