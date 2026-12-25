import { CLI_UPDATE_CAPABILITY } from '@pitter/orca-client'
import { RunCliUpdateRequest, StopPortRequest, type ApiError, type CliUpdates } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type { HostsService } from './hosts-service.js'
import { toApiError } from '../shared/http.js'

/**
 * 상태 줄이 쓰는 기기 정보: 포트, 리소스, 에이전트 CLI 업데이트.
 * 읽기는 누구나, 프로세스를 끝내거나 CLI를 올리는 일은 외부에서 잠금을 푼 뒤에만 한다.
 */
export function mountMachineRoutes(
  app: Hono,
  hosts: HostsService,
  unlocked: (c: Context) => boolean = () => true,
): void {
  const base = '/api/v1/hosts/:id'
  type Machine = ReturnType<HostsService['machineFor']>
  const handle = (run: (m: Machine, c: Context) => Promise<object>) => async (c: Context) => {
    try {
      return c.json(await run(hosts.machineFor(c.req.param('id')!), c))
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  }
  const locked = (c: Context) =>
    c.json({ code: 'locked', message: '원격 관리 잠금을 풀어야 한다.' } satisfies ApiError, 403)
  const bad = (c: Context, message: string) => c.json({ code: 'bad_request', message } satisfies ApiError, 400)

  app.get(
    `${base}/ports`,
    handle((m) => m.machine.ports(m.conn)),
  )
  app.get(
    `${base}/resources`,
    handle((m) => m.machine.resources(m.conn)),
  )
  app.get(
    `${base}/cli-updates`,
    handle(async (m, c) =>
      hosts.capabilities(c.req.param('id')!).includes(CLI_UPDATE_CAPABILITY)
        ? m.machine.updates(m.conn)
        : ({ supported: false, updates: [] } satisfies CliUpdates),
    ),
  )
  app.post(`${base}/ports/stop`, async (c) => {
    if (!unlocked(c)) return locked(c)
    const body = StopPortRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return bad(c, 'pid와 port가 필요하다.')
    return handle((m) => m.machine.stopPort(m.conn, body.data))(c)
  })
  app.post(`${base}/cli-updates`, async (c) => {
    if (!unlocked(c)) return locked(c)
    const body = RunCliUpdateRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return bad(c, 'agent가 필요하다.')
    return handle((m) => m.machine.runUpdate(m.conn, body.data.agent))(c)
  })
}
