// 자료 읽기를 Electron의 utilityProcess로 띄운다. 이 앱의 실행 파일은 Node로 돌지 않게 막아(electron-builder.yml의
// runAsNode) child_process의 fork를 쓸 수 없다.
import type { ReaderSpawn } from '@pitter/server'
import { utilityProcess } from 'electron'
import { knowledgeFiles } from './knowledge.js'

export const utilityReader: ReaderSpawn = (file) => {
  const child = utilityProcess.fork(file, [], {
    // 앱의 환경 변수(토큰 등)를 넘기지 않는다. 비워 두면 Electron이 앱의 것을 모두 물려주므로 하나를 넣는다.
    env: { PITTER_READER: '1' },
    // 메모리를 다 쓰면 이 프로세스만 끝난다. --max-old-space-size를 그대로 주면 utilityProcess가 무시한다.
    execArgv: ['--js-flags=--max-old-space-size=1024'],
    serviceName: 'Pitter Reader',
    stdio: 'ignore',
  })
  let started = false
  child.once('spawn', () => {
    started = true
  })
  return {
    send: (job) => child.postMessage(job),
    kill: () => void child.kill(),
    onMessage: (cb) =>
      void child.once('message', (result) => {
        cb(result)
        child.kill()
      }),
    onEnd: (cb) => void child.once('exit', (code) => cb(started ? undefined : `종료 코드 ${code}`)),
  }
}

/** 서버에 넘기는 지식의 파일과 읽기 프로세스를 띄우는 방법. */
export const knowledgeParts = (here: string) => ({ ...knowledgeFiles(here), spawnReader: utilityReader })
