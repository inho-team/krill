// Runs source reading in Electron's utilityProcess. This app's executable is blocked from running as Node
// (runAsNode in electron-builder.yml), so fork from child_process cannot be used.
import type { ReaderSpawn } from '@pitter/server'
import { utilityProcess } from 'electron'
import { knowledgeFiles } from './knowledge.js'

export const utilityReader: ReaderSpawn = (file) => {
  const child = utilityProcess.fork(file, [], {
    // Do not pass the app's environment variables (tokens and so on). If left empty, Electron passes all of the app's, so put one in.
    env: { PITTER_READER: '1' },
    // When memory runs out, only this process ends. utilityProcess ignores --max-old-space-size when given directly.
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
    onEnd: (cb) => void child.once('exit', (code) => cb(started ? undefined : `exit code ${code}`)),
  }
}

/** The knowledge files passed to the server and how to launch the reader process. */
export const knowledgeParts = (here: string) => ({ ...knowledgeFiles(here), spawnReader: utilityReader })
