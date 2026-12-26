import { existsSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Checkpoint } from '../src/session-log.js'
import { SessionManager } from '../src/session-manager.js'

// Tests only. Usage: driver <folder> <host executable> [conpty.dll]
const [dir, binary, conptyDllPath] = process.argv.slice(2)
const manager = await SessionManager.open({
  dir: dir!,
  binary: binary!,
  ...(conptyDllPath ? { conptyDllPath } : {}),
  // While the folder contains a disk-full file, acts as if the disk were full.
  writeFile: (path, data, flag) => {
    if (existsSync(join(dir!, 'disk-full'))) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
    writeFileSync(path, data, { flag, mode: 0o600 })
  },
  onHostLost: (reason) => {
    console.error(`Lost the host: ${reason}`)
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
  // Confirms that the host has received the input, so it survives a kill right after the reply. The host handles commands in order.
  write: async (id, text) => {
    manager.write(id, text)
    await manager['host'].call({ op: 'ping' })
  },
  resize: (id, cols, rows) => manager.resize(id, cols, rows),
  close: (id) => manager.close(id),
  snapshot,
}

// On Windows pipes, dying before an asynchronous write finishes loses the reply, so write synchronously.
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
