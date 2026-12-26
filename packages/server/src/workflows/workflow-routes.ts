import { WorkflowInput, WorkflowScope, type ApiError } from '@pitter/protocol'
import type { Hono } from 'hono'
import * as zod from 'zod'
import { body, id, run } from '../teams/teams-routes.js'
import { TeamBadInput } from '../teams/teams.js'
import { WorkflowChanged, type WorkflowsService } from './workflows.js'

/** The runner (Task 3). Manual runs, human decisions, cancel. */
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

/** REST for workflows. All return the full snapshot after the change. Phones (device cookie) use it too. */
export function mountWorkflowRoutes(app: Hono, workflows: WorkflowsService, runner: WorkflowRunner): void {
  app.get('/api/v1/workflows', (c) => run(c, () => workflows.snapshot()))
  app.post('/api/v1/workflows/ensure', (c) =>
    run(c, async () => {
      const e = await body(c, Ensure)
      return workflows.ensure(e.scope, e.ownerId, e.process)
    }),
  )
  // ?base= is the updatedAt from when editing began. Without it, the later save wins.
  app.put('/api/v1/workflows/:id', async (c) => {
    try {
      const input = await body(c, WorkflowInput)
      const raw = c.req.query('base')
      const base = raw === undefined ? undefined : Number(raw)
      if (base !== undefined && !Number.isSafeInteger(base)) throw new TeamBadInput('base is not a number')
      return c.json(workflows.save(id(c), input, base))
    } catch (e) {
      if (e instanceof WorkflowChanged) return c.json({ code: 'conflict', message: e.message } satisfies ApiError, 409)
      return run(c, () => {
        throw e
      })
    }
  })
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
