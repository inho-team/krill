import type {
  CalendarChange,
  CalendarEvent,
  CalendarStatus,
  ScheduleChange,
  ScheduleSnapshot,
  TicketInput,
  TicketPatch,
  TicketsSnapshot,
  WorkflowInput,
  WorkflowScope,
  WorkflowsSnapshot,
} from '@pitter/protocol'
import { call, RequestFailed, type Credentials, type Fetch } from './api'

/** Creates, edits and deletes tickets. The changed list also arrives over the connection. */
export function tickets(doFetch: Fetch, c: Credentials) {
  const send = async (method: string, path: string, body?: unknown): Promise<TicketsSnapshot> => {
    const v = await call(doFetch, c.origin, `/api/v1/tickets${path}`, {
      method,
      token: c.token,
      ...(body === undefined ? {} : { body }),
    })
    if (typeof v !== 'object' || v === null || !Array.isArray((v as TicketsSnapshot).tickets))
      throw new RequestFailed('refused')
    return v as TicketsSnapshot
  }
  return {
    create: (input: TicketInput) => send('POST', '', input),
    patch: (id: string, patch: TicketPatch) => send('PATCH', `/${encodeURIComponent(id)}`, patch),
    remove: (id: string) => send('DELETE', `/${encodeURIComponent(id)}`),
  }
}
export type Tickets = ReturnType<typeof tickets>

/** Edits, turns on and runs workflows, and answers running ones. The changed list also arrives over the connection. */
export function workflows(doFetch: Fetch, c: Credentials) {
  const send = async (path: string, body: unknown = {}, method = 'POST'): Promise<WorkflowsSnapshot> => {
    const v = await call(doFetch, c.origin, `/api/v1${path}`, {
      method,
      token: c.token,
      ...(method === 'DELETE' ? {} : { body }),
    })
    const s = v as WorkflowsSnapshot | null
    if (typeof s !== 'object' || !Array.isArray(s?.workflows) || !Array.isArray(s.runs))
      throw new RequestFailed('refused')
    return s
  }
  const flow = (id: string) => `/workflows/${encodeURIComponent(id)}`
  const run = (id: string) => `/runs/${encodeURIComponent(id)}`
  return {
    setOn: (id: string, on: boolean) => send(`${flow(id)}/on`, { on }),
    run: (id: string) => send(`${flow(id)}/run`),
    decide: (id: string, option: string) => send(`${run(id)}/decide`, { option }),
    cancel: (id: string) => send(`${run(id)}/cancel`),
    create: (scope: WorkflowScope, ownerId: string, process: WorkflowInput) =>
      send('/workflows/ensure', { scope, ownerId, process }),
    /** at is the updatedAt from when editing started. If another device changed it meanwhile, it is a conflict. */
    save: async (id: string, input: WorkflowInput, at: number) => {
      try {
        return await send(`${flow(id)}?base=${at}`, input, 'PUT')
      } catch (e) {
        if (e instanceof RequestFailed && e.code === 'conflict') return 'conflict' as const
        throw e
      }
    },
    remove: (id: string) => send(flow(id), undefined, 'DELETE'),
  }
}
export type WorkflowsApi = ReturnType<typeof workflows>

/** The schedule, and the Google Calendar connected on the computer. Accounts can be connected and disconnected only on the computer. */
export function schedule(doFetch: Fetch, c: Credentials) {
  const send = (path: string, body?: unknown, timeoutMs?: number) =>
    call(doFetch, c.origin, `/api/v1${path}`, {
      token: c.token,
      ...(body === undefined ? {} : { method: 'POST', body }),
      ...(timeoutMs ? { timeoutMs } : {}),
    })
  const read = (v: unknown): ScheduleSnapshot => {
    const s = v as ScheduleSnapshot | null
    if (typeof s !== 'object' || !Array.isArray(s?.items) || typeof s.revision !== 'number')
      throw new RequestFailed('refused')
    return s
  }
  return {
    list: async () => read(await send('/schedule')),
    /** If another device changed it meanwhile, it is a conflict. */
    save: async (change: ScheduleChange) => {
      try {
        return read(await send('/schedule', change))
      } catch (e) {
        if (e instanceof RequestFailed && e.code === 'conflict') return 'conflict' as const
        throw e
      }
    },
    // Asking Google can be slow.
    google: () => send('/calendar/status') as Promise<CalendarStatus>,
    events: async (month: string) => {
      const v = await send(`/calendar/events?month=${encodeURIComponent(month)}`, undefined, 30_000)
      if (!Array.isArray(v)) throw new RequestFailed('refused')
      return v as CalendarEvent[]
    },
    write: async (change: CalendarChange) => void (await send('/calendar/events', change, 30_000)),
  }
}
export type ScheduleApi = ReturnType<typeof schedule>
