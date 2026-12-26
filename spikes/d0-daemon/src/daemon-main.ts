import { createInterface } from 'node:readline'
import { SessionStore } from './session-store.js'

type Command =
  | { op: 'create'; file: string; args: string[]; cwd: string }
  | { op: 'write'; id: string; text: string }
  | { op: 'screen' | 'close' | 'jobPids'; id: string }
  | { op: 'list' | 'shutdown' }

const [dir, binary, conptyDllPath] = process.argv.slice(2)
if (!dir || !binary) throw new Error('Usage: daemon-main <folder> <host executable> [conpty.dll]')

const store = await SessionStore.open({ dir, binary, ...(conptyDllPath ? { conptyDllPath } : {}) })
store.onHostLost((reason) => {
  console.error(`lost the host: ${reason}`)
  process.exit(1)
})

// Keeps living even if the side that started the daemon ends and stdin and stdout close. The host connection holds the process.
process.stdout.on('error', () => undefined)
const reply = (message: object) => process.stdout.write(`${JSON.stringify(message)}\n`)

async function run(c: Command): Promise<unknown> {
  switch (c.op) {
    case 'create':
      return await store.create({ file: c.file, args: c.args, cwd: c.cwd })
    case 'write':
      return store.write(c.id, c.text)
    case 'screen':
      return await store.screen(c.id)
    case 'close':
      return await store.close(c.id)
    case 'jobPids':
      return await store.jobPids(c.id)
    case 'shutdown':
      return await store.shutdownHost()
    case 'list':
      return store.list()
  }
}

// Commands are handled one at a time in the order received and answered in the same order.
let queue: Promise<void> = Promise.resolve()
createInterface({ input: process.stdin }).on('line', (line) => {
  queue = queue.then(async () => {
    try {
      reply({ ok: true, value: (await run(JSON.parse(line) as Command)) ?? null })
    } catch (e) {
      reply({ ok: false, error: (e as Error).message })
    }
  })
})
reply({ ready: true, pid: process.pid, hostPid: store.hostPid })
