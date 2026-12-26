// 시험에서 읽기 프로세스를 Node의 fork로 띄운다. 앱은 Electron의 utilityProcess를 쓴다(apps/desktop/src/knowledge.ts).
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
  // 띄우거나 보내다 생긴 오류는 close로 이어진다.
  child.on('error', () => {})
  return {
    send: (job) => void child.send(job, () => {}),
    kill: () => void child.kill(),
    onMessage: (cb) => void child.once('message', (m) => cb(m as ReadResult)),
    onEnd: (cb) => void child.once('close', () => cb(child.pid === undefined ? '띄우지 못했다' : undefined)),
  }
}
