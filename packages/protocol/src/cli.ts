import * as z from 'zod'
import { TICKET_KEY_PREFIX, TICKET_STATUSES, TicketInput } from './ticket.js'

/** 서버가 데이터 폴더의 cli.json에 쓰는 명령 접속 정보. 앱을 켤 때마다 새로 만든다. */
export const CliConnection = z.object({ v: z.literal(1), url: z.url(), token: z.string().min(1) })
export type CliConnection = z.infer<typeof CliConnection>

/** 명령으로 만들 때 받는 값. 길이 제한은 화면(TicketInput)과 같다. */
export const CliTicketCreate = TicketInput.pick({ title: true, body: true }).strict()
export type CliTicketCreate = z.infer<typeof CliTicketCreate>

/** 명령으로 고칠 수 있는 값은 상태와 링크뿐이다. */
export const CliTicketUpdate = TicketInput.pick({ status: true, link: true })
  .strict()
  .refine((p) => p.status !== undefined || p.link !== undefined, '상태나 링크가 필요하다.')
export type CliTicketUpdate = z.infer<typeof CliTicketUpdate>

/** 명령에 보이는 티켓. 담당은 팀원 이름으로 낸다. */
export const CliTicket = z.object({
  key: z.string(),
  title: z.string(),
  body: z.string(),
  tag: z.string(),
  status: z.enum(TICKET_STATUSES),
  assignee: z.string().nullable(),
  link: z.string(),
  updatedAt: z.number(),
})
export type CliTicket = z.infer<typeof CliTicket>

/** KRL-12 → 12. 대소문자를 가리지 않는다. 키가 아니면 undefined. */
export function parseTicketKey(s: string): number | undefined {
  const m = new RegExp(`^${TICKET_KEY_PREFIX}-([1-9]\\d*)$`, 'i').exec(s)
  const n = m ? Number(m[1]) : NaN
  return Number.isSafeInteger(n) ? n : undefined
}
