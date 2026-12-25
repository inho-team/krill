import { WorkflowInput, WorkflowScope } from '@pitter/protocol'
import type { Hono } from 'hono'
import * as zod from 'zod'
import { body, id, run } from '../teams/teams-routes.js'
import type { WorkflowsService } from './workflows.js'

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

/** 워크플로우 REST. 모두 바뀐 뒤 전체 스냅샷을 돌려준다. 폰(기기 쿠키)도 쓴다. */
export function mountWorkflowRoutes(app: Hono, workflows: WorkflowsService, runner: WorkflowRunner): void {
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
