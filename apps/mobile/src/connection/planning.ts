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

/** 티켓을 만들고 고치고 지운다. 바뀐 목록은 연결로도 온다. */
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

/** 워크플로를 고치고 켜고 돌리고, 도는 실행에 답한다. 바뀐 목록은 연결로도 온다. */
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
    /** at은 고치기 시작할 때의 updatedAt이다. 그사이 다른 기기가 바꿨으면 conflict다. */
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

/** 일정과, 컴퓨터에 연결한 Google 캘린더. 계정을 연결하고 끊는 일은 컴퓨터에서만 된다. */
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
    /** 그사이 다른 기기가 바꿨으면 conflict다. */
    save: async (change: ScheduleChange) => {
      try {
        return read(await send('/schedule', change))
      } catch (e) {
        if (e instanceof RequestFailed && e.code === 'conflict') return 'conflict' as const
        throw e
      }
    },
    // Google에 묻는 것은 느릴 수 있다.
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
