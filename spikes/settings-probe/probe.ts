// 설정 묶음 시험: orca accounts.list 응답 모양을 본다(버리는 시험). 이메일·이름·경로는 가린다.
import { loadDevHost, prepareDevHome } from '../../packages/orca-client/conformance/dev-hosts.js'
import { raw } from '../../packages/orca-client/conformance/raw.js'

const host = process.env.HOST ?? 'macbook'
prepareDevHome()
const conn = loadDevHost(host)
const redact = (v: unknown): unknown => {
  if (typeof v === 'string') {
    if (/@/.test(v)) return '<email>'
    if (/\/Users\/|C:\\/.test(v)) return '<path>'
    return v.length > 80 ? `${v.slice(0, 40)}…` : v
  }
  if (Array.isArray(v)) return v.slice(0, 3).map(redact)
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, /name|email|login|label/i.test(k) && typeof x === 'string' ? '<redacted>' : redact(x)]),
    )
  return v
}
for (const [m, p] of [
  ['accounts.list', { refreshUsage: false }],
  ['status.get', undefined],
] as const) {
  try {
    console.log(`== ${m}\n${JSON.stringify(redact(await raw(conn, m, p)), null, 1).slice(0, 5000)}`)
  } catch (e) {
    console.log(`== ${m} ERROR ${(e as Error).message}`)
  }
}
process.exit(0)
