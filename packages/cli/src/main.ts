// pitter 명령의 시작점. 앱 안에서는 pitter.mjs로 묶인다.
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { text } from 'node:stream/consumers'
import { run } from './run.js'

// `| head`처럼 받는 쪽이 먼저 닫혀도 하던 일은 마친다. 보내던 요청을 끊지 않는다.
for (const s of [process.stdout, process.stderr])
  s.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EPIPE') throw e
  })

process.exitCode = await run(process.argv.slice(2), {
  out: (s) => void process.stdout.write(s),
  err: (s) => void process.stderr.write(s),
  tty: process.stderr.isTTY,
  env: process.env,
  home: homedir(),
  platform: process.platform,
  runtime: process.execPath,
  cwd: process.cwd(),
  // 터미널에서 입력 없이 부르면 기다리지 않고 빈 본문으로 본다.
  stdin: async () => (process.stdin.isTTY ? '' : text(process.stdin)),
  uuid: randomUUID,
  now: Date.now,
  fetch,
})
