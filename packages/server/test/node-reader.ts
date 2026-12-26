// In tests the reading process starts with Node's fork. The app uses Electron's utilityProcess (apps/desktop/src/knowledge.ts).
import { fork } from 'node:child_process'
import type { ReadResult } from '../src/knowledge/reader/types.js'
import type { ReaderSpawn } from '../src/knowledge/reader-process.js'

export const nodeReader: ReaderSpawn = (file) => {
  const child = fork(file, [], {
    env: {},
    execArgv: ['--max-old-space-size=1024', '--import', 'tsx'],
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  // Errors while starting or sending lead to close.
  child.on('error', () => {})
  return {
    send: (job) => void child.send(job, () => {}),
    kill: () => void child.kill(),
    onMessage: (cb) => void child.once('message', (m) => cb(m as ReadResult)),
    onEnd: (cb) => void child.once('close', () => cb(child.pid === undefined ? 'could not be started' : undefined)),
  }
}
