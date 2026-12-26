import type { TerminalEnd, TerminalSnapshot } from '../src/index.js'

/** Collects the received output and waits until the wanted text appears. */
export function collector() {
  let output = ''
  let snapshot: TerminalSnapshot | undefined
  let ended: TerminalEnd | undefined
  const waiters: (() => void)[] = []
  const poke = () => waiters.splice(0).forEach((w) => w())
  const until = (ok: () => boolean, what: string, ms = 20_000) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`${what}: did not arrive within ${ms}ms. End of output: ${output.slice(-200)}`)),
        ms,
      )
      const check = () => {
        if (ok()) {
          clearTimeout(timer)
          resolve()
        } else if (ended && !ok()) {
          clearTimeout(timer)
          reject(new Error(`${what}: the stream ended ${JSON.stringify(ended)}`))
        } else waiters.push(check)
      }
      check()
    })
  return {
    sink: {
      onSnapshot: (s: TerminalSnapshot) => ((snapshot = s), poke()),
      onData: (d: string) => ((output += d), poke()),
      onResize: () => poke(),
      onEnd: (e: TerminalEnd) => ((ended = e), poke()),
    },
    output: () => output,
    snapshot: () => snapshot,
    ended: () => ended,
    until,
  }
}
