import { spawn } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Post } from '../../../packages/server/src/remote/native-push.js'

/** Creates a key that works nowhere. The server takes it for a real key and signs with it. */
export function fakePushKeys(dataDir: string): void {
  const dir = join(dataDir, 'push-keys')
  mkdirSync(dir)
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  writeFileSync(join(dir, 'AuthKey_FAKEKEY000.p8'), privateKey.export({ type: 'pkcs8', format: 'pem' }))
  writeFileSync(join(dir, 'apple-team.txt'), 'FAKETEAM00')
}

/** Instead of Apple, delivers straight to the running simulator. The token is not used. */
export const pushToSimulator: Post = (_url, headers, body) =>
  new Promise((done, fail) => {
    const p = spawn('xcrun', ['simctl', 'push', 'booted', headers['apns-topic']!, '-'], {
      stdio: ['pipe', 'inherit', 'inherit'],
    })
    p.on('error', fail)
    p.on('exit', (code) => {
      console.log(`notification ${body}`)
      done({ status: code === 0 ? 200 : 500, body: '' })
    })
    p.stdin.end(body)
  })
