import { writeSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { SessionManager, type Checkpoint } from '../src/index.js'

// 시험 전용. 사용법: driver <폴더> <호스트 실행 파일> [conpty.dll]
const [dir, binary, conptyDllPath] = process.argv.slice(2)
const manager = await SessionManager.open({
  dir: dir!,
  binary: binary!,
  ...(conptyDllPath ? { conptyDllPath } : {}),
  onHostLost: (reason) => {
    console.error(`호스트를 잃었다: ${reason}`)
    process.exit(1)
  },
})

const snapshot = async (id: string): Promise<Checkpoint> => {
  let found: Checkpoint | undefined
  const noop = () => undefined
  const detach = await manager.attach(id, { snapshot: (s) => (found = s), data: noop, resize: noop, exit: noop })
  detach()
  return found!
}
const ops: Record<string, (...params: any[]) => unknown> = {
  list: () => manager.list(),
  create: (opts) => manager.create(opts),
  write: (id, text) => manager.write(id, text),
  resize: (id, cols, rows) => manager.resize(id, cols, rows),
  close: (id) => manager.close(id),
  snapshot,
}

// Windows 파이프에서는 비동기 쓰기가 끝나기 전에 죽으면 답이 사라져 동기로 쓴다.
const reply = (message: object) => writeSync(1, `${JSON.stringify(message)}\n`)
let queue: Promise<void> = Promise.resolve()
createInterface({ input: process.stdin }).on('line', (line) => {
  queue = queue.then(async () => {
    const { op, params } = JSON.parse(line) as { op: string; params: unknown[] }
    try {
      reply({ value: (await ops[op]!(...params)) ?? null })
    } catch (e) {
      reply({ error: (e as Error).message })
    }
  })
})
reply({ ready: true })
