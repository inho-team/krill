import { CLI_UPDATE_CAPABILITY } from '@pitter/orca-client'
import { RunCliUpdateRequest, StopPortRequest, type ApiError, type CliUpdates } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type { HostsService } from './hosts-service.js'
import { toApiError } from '../shared/http.js'

/**
 * Device information used by the status bar: ports, resources, agent CLI updates.
 * Anyone can read; ending a process or updating a CLI from outside requires opening the lock first.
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
    c.json({ code: 'locked', message: 'The remote admin lock must be opened.' } satisfies ApiError, 403)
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
    if (!body.success) return bad(c, 'pid and port are required.')
    return handle((m) => m.machine.stopPort(m.conn, body.data))(c)
  })
  app.post(`${base}/cli-updates`, async (c) => {
    if (!unlocked(c)) return locked(c)
    const body = RunCliUpdateRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return bad(c, 'agent is required.')
    return handle((m) => m.machine.runUpdate(m.conn, body.data.agent))(c)
  })
}
