import type { TerminalEnd, TerminalSnapshot } from '../src/index.js'

/** 받은 출력을 모으고, 원하는 글이 나올 때까지 기다린다. */
export function collector() {
  let output = ''
  let snapshot: TerminalSnapshot | undefined
  let ended: TerminalEnd | undefined
  const waiters: (() => void)[] = []
  const poke = () => waiters.splice(0).forEach((w) => w())
  const until = (ok: () => boolean, what: string, ms = 20_000) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`${what}: ${ms}ms 안에 오지 않았다. 출력 끝: ${output.slice(-200)}`)),
        ms,
      )
      const check = () => {
        if (ok()) {
          clearTimeout(timer)
          resolve()
        } else if (ended && !ok()) {
          clearTimeout(timer)
          reject(new Error(`${what}: 스트림이 끝났다 ${JSON.stringify(ended)}`))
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
