import { spawn } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Post } from '../../../packages/server/src/remote/native-push.js'

/** 아무 데도 통하지 않는 키를 만들어 둔다. 서버가 진짜 키로 알고 서명한다. */
export function fakePushKeys(dataDir: string): void {
  const dir = join(dataDir, 'push-keys')
  mkdirSync(dir)
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  writeFileSync(join(dir, 'AuthKey_FAKEKEY000.p8'), privateKey.export({ type: 'pkcs8', format: 'pem' }))
  writeFileSync(join(dir, 'apple-team.txt'), 'FAKETEAM00')
}

/** Apple 대신 켜져 있는 시뮬레이터에 바로 넣는다. 토큰은 쓰지 않는다. */
export const pushToSimulator: Post = (_url, headers, body) =>
  new Promise((done, fail) => {
    const p = spawn('xcrun', ['simctl', 'push', 'booted', headers['apns-topic']!, '-'], {
      stdio: ['pipe', 'inherit', 'inherit'],
    })
    p.on('error', fail)
    p.on('exit', (code) => {
      console.log(`알림 ${body}`)
      done({ status: code === 0 ? 200 : 500, body: '' })
    })
    p.stdin.end(body)
  })
