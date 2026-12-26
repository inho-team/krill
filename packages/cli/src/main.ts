// Entry point of the pitter command. Bundled as pitter.mjs inside the app.
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { text } from 'node:stream/consumers'
import { run } from './run.js'

// Finishes the work even if the receiving side closes first, as with `| head`. A request being sent is not cut off.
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
  // When called from a terminal without input, treats it as an empty body instead of waiting.
  stdin: async () => (process.stdin.isTTY ? '' : text(process.stdin)),
  uuid: randomUUID,
  now: Date.now,
  fetch,
})
