// krill 명령의 시작점. 앱 안에서는 krill.mjs로 묶인다.
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { text } from 'node:stream/consumers'
import { run } from './run.js'

process.exitCode = await run(process.argv.slice(2), {
  out: (s) => void process.stdout.write(s),
  err: (s) => void process.stderr.write(s),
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
