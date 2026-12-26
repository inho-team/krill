import { readFileSync } from 'node:fs'
import { z } from 'zod'

const reason = z.string().trim().min(1)
/** 넷 가운데 하나만 적는다. grade는 만들 명령의 등급이다. confirm은 --confirm, ask는 앱에서 승인받는다. */
const Entry = z.union([
  z.strictObject({ command: reason }),
  z.strictObject({ user: reason }),
  z.strictObject({ screen: reason }),
  z.strictObject({ todo: z.enum(['P2', 'P3', 'P4', 'P5']), grade: z.enum(['confirm', 'ask']).optional() }),
])
export const ParityTable = z.strictObject({
  todo: z.number().int().nonnegative(),
  calls: z.record(z.string(), Entry),
  /** 경로에서 읽지 못하는 별도 소켓과 데스크톱 메뉴. */
  manual: z.record(z.string(), Entry),
})
export type ParityTable = z.infer<typeof ParityTable>

export const readTable = () =>
  ParityTable.parse(JSON.parse(readFileSync(new URL('../../../scripts/cli-parity.json', import.meta.url), 'utf8')))

/** 화면이 부르는 것과 대응표의 차이. 맞으면 빈 배열이다. */
export function compare(calls: readonly string[], table: ParityTable): string[] {
  const now = new Set(calls)
  const todo = [...Object.values(table.calls), ...Object.values(table.manual)].filter((e) => 'todo' in e).length
  return [
    ...calls.filter((c) => !Object.hasOwn(table.calls, c)).map((c) => `대응표에 없다: ${c}`),
    ...Object.keys(table.calls)
      .filter((c) => !now.has(c))
      .map((c) => `화면이 더는 부르지 않는다: ${c}`),
    ...(todo === table.todo ? [] : [`맨 위의 todo는 ${table.todo}인데 실제로는 ${todo}개다`]),
  ]
}
