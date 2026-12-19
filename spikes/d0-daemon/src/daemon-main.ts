import { createInterface } from 'node:readline'
import { SessionStore } from './session-store.js'

type Command =
  | { op: 'create'; file: string; args: string[]; cwd: string }
  | { op: 'write'; id: string; text: string }
  | { op: 'screen' | 'close' | 'jobPids'; id: string }
  | { op: 'list' | 'shutdown' }

const [dir, binary, conptyDllPath] = process.argv.slice(2)
if (!dir || !binary) throw new Error('사용법: daemon-main <폴더> <호스트 실행 파일> [conpty.dll]')

const store = await SessionStore.open({ dir, binary, ...(conptyDllPath ? { conptyDllPath } : {}) })
store.onHostLost((reason) => {
  console.error(`호스트를 잃었다: ${reason}`)
  process.exit(1)
})

// 데몬을 띄운 쪽이 끝나 stdin·stdout이 닫혀도 계속 산다. 호스트 연결이 프로세스를 붙든다.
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

// 명령은 온 순서대로 하나씩 처리하고 같은 순서로 답한다.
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
