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

/** Shared by the team and workflow routes. Turns errors into answers for the screen. */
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
/** Reads the request body according to its schema. */
export const body = async <T>(c: Context, schema: z.ZodType<T>): Promise<T> => {
  const r = schema.safeParse(await c.req.json().catch(() => null))
  if (!r.success) throw new TeamBadInput(r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '))
  return r.data
}
export const id = (c: Context) => c.req.param('id')!

/** REST for teams, members and tickets. All return the full snapshot after the change. Phones (device cookie) use it too. */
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
