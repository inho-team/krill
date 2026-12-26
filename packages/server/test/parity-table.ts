import { readFileSync } from 'node:fs'
import { z } from 'zod'

const reason = z.string().trim().min(1)
/** Exactly one of the four. grade is for the future command: confirm needs --confirm, ask needs approval in the app. */
const Entry = z.union([
  z.strictObject({ command: reason }),
  z.strictObject({ user: reason }),
  z.strictObject({ screen: reason }),
  z.strictObject({ todo: z.enum(['P2', 'P3', 'P4', 'P5']), grade: z.enum(['confirm', 'ask']).optional() }),
])
export const ParityTable = z.strictObject({
  todo: z.number().int().nonnegative(),
  calls: z.record(z.string(), Entry),
  /** Separate sockets and desktop menus, which the routes do not show. */
  manual: z.record(z.string(), Entry),
})
export type ParityTable = z.infer<typeof ParityTable>

export const readTable = () =>
  ParityTable.parse(JSON.parse(readFileSync(new URL('../../../scripts/cli-parity.json', import.meta.url), 'utf8')))

/** Differences between the calls and the table. Empty when they match. */
export function compare(calls: readonly string[], table: ParityTable): string[] {
  const now = new Set(calls)
  const todo = [...Object.values(table.calls), ...Object.values(table.manual)].filter((e) => 'todo' in e).length
  return [
    ...calls.filter((c) => !Object.hasOwn(table.calls, c)).map((c) => `Not in the table: ${c}`),
    ...Object.keys(table.calls)
      .filter((c) => !now.has(c))
      .map((c) => `No longer called: ${c}`),
    ...(todo === table.todo ? [] : [`todo says ${table.todo} but there are ${todo}`]),
  ]
}
