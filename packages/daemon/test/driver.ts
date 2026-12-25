import { existsSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Checkpoint } from '../src/session-log.js'
import { SessionManager } from '../src/session-manager.js'

// 시험 전용. 사용법: driver <폴더> <호스트 실행 파일> [conpty.dll]
const [dir, binary, conptyDllPath] = process.argv.slice(2)
const manager = await SessionManager.open({
  dir: dir!,
  binary: binary!,
  ...(conptyDllPath ? { conptyDllPath } : {}),
  // 폴더에 disk-full 파일이 있는 동안 디스크가 가득 찬 것처럼 군다.
  writeFile: (path, data, flag) => {
    if (existsSync(join(dir!, 'disk-full'))) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
    writeFileSync(path, data, { flag, mode: 0o600 })
  },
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
const ops: Record<string, (...params: never[]) => unknown> = {
  list: () => manager.list(),
  create: (opts) => manager.create(opts),
  // 답한 직후 강제 종료해도 입력이 남게 호스트가 받은 것까지 확인한다. 호스트는 명령을 순서대로 처리한다.
  write: async (id, text) => {
    manager.write(id, text)
    await manager['host'].call({ op: 'ping' })
  },
  resize: (id, cols, rows) => manager.resize(id, cols, rows),
  close: (id) => manager.close(id),
  snapshot,
}

// Windows 파이프에서는 비동기 쓰기가 끝나기 전에 죽으면 답이 사라져 동기로 쓴다.
const reply = (message: object) => writeSync(1, `${JSON.stringify(message)}\n`)
let queue: Promise<void> = Promise.resolve()
createInterface({ input: process.stdin }).on('line', (line) => {
  queue = queue.then(async () => {
    const { op, params } = JSON.parse(line) as { op: string; params: never[] }
    try {
      reply({ value: (await ops[op]!(...params)) ?? null })
    } catch (e) {
      reply({ error: (e as Error).message })
    }
  })
})
reply({ ready: true })
