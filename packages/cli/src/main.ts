// krill 명령의 시작점. 앱 안에서는 krill.mjs로 묶인다.
import { homedir } from 'node:os'
import { text } from 'node:stream/consumers'
import { run } from './run.js'

process.exitCode = await run(process.argv.slice(2), {
  out: (s) => void process.stdout.write(s),
  err: (s) => void process.stderr.write(s),
  env: process.env,
  home: homedir(),
  stdin: () => text(process.stdin),
  fetch,
})
