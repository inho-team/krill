import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ClientMessage } from '@pitter/protocol'
import { onTestFinished } from 'vitest'
import { start } from './external-fixture.js'
import { fakeBrowser } from './fake-browser.js'
import { nodeReader } from './node-reader.js'

const src = (path: string) => fileURLToPath(new URL(`../src/knowledge/${path}`, import.meta.url))

/** HTTP routes and WebSocket requests that the screen uses, read from an assembled server with every optional feature on. */
export async function screenCalls(): Promise<string[]> {
  const found = new Set<string>()
  const dir = mkdtempSync(join(tmpdir(), 'pitter-parity-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const t = await start('ok', undefined, {
    browser: fakeBrowser().host,
    browsersHome: dir,
    mail: { cleaner: { worker: fileURLToPath(new URL('../../mail/src/clean-worker.ts', import.meta.url)) } },
    knowledge: {
      dir: join(dir, 'knowledge'),
      reader: src('reader/main.ts'),
      indexWorker: src('index-worker.ts'),
      spawnReader: nodeReader,
      execArgv: ['--import', 'tsx'],
      ai: async () => '',
    },
    onRoutes: (at, routes) => {
      for (const { method, path } of routes)
        // ALL marks middleware and * marks static files.
        if (method !== 'ALL' && path.startsWith('/api/v1/') && !path.includes('*')) found.add(`${method} ${path}`)
    },
  })
  await t.enable()
  await t.stop()
  for (const o of ClientMessage.options) found.add(`WS ${o.shape.type.value}`)
  return [...found].sort()
}
