// 앱 이름이 krill일 때 암호화한 파일을 연다. 0.4.1 이하에서 바로 올라오는 사람이 없을 때 지운다.
import { spawn } from 'node:child_process'
import { basename } from 'node:path'
import type { Cipher } from './login-store.js'

/** 이 변수에 옛 이름을 담아 앱을 띄우면 창 없이 파일 하나만 열고 끝난다. */
export const OPEN_OLD = 'PITTER_OPEN_OLD'

/** 옛 키의 이름. 격리해 띄운 설치본은 자기 시험용 이름을 쓴다. */
export const oldName = (exec: string, isolated: boolean) => (isolated ? `${basename(exec)} Test-old` : 'krill')

/** 누구나 이 변수로 앱을 띄울 수 있다. 지금 쓰는 키(Pitter)는 이 길로 열지 않는다. 거기에는 본인 확인이 없다. */
export const isOldName = (name: string, exec: string) => name === oldName(exec, false) || name === oldName(exec, true)

/** 새 키로 열어 보고, 안 되면 옛 키로 연다. 저장은 늘 새 키로 한다. */
export function withOldKey(cipher: Cipher, openOld: (data: Buffer) => Promise<string>): Cipher {
  return {
    seal: cipher.seal,
    open: async (data) => {
      try {
        const text = await cipher.open(data)
        // 다른 키로도 드물게 풀린다. 저장하는 내용은 모두 JSON이므로 글이 맞는지까지 본다.
        JSON.parse(text)
        return text
      } catch (e) {
        try {
          return await openOld(data)
        } catch {
          throw e
        }
      }
    },
  }
}

/** 같은 앱을 옛 이름으로 한 번 띄워 연다. macOS가 키체인 확인 창을 띄울 수 있어 시간을 제한하지 않는다. */
export function openWith(name: string, exec: string, args: string[] = []): (data: Buffer) => Promise<string> {
  return (data) =>
    new Promise((ok, fail) => {
      const c = spawn(exec, args, { env: { ...process.env, [OPEN_OLD]: name }, stdio: ['pipe', 'pipe', 'ignore'] })
      const out: Buffer[] = []
      c.stdout.on('data', (d: Buffer) => out.push(d))
      c.once('error', fail)
      c.once('close', (code) =>
        code === 0 ? ok(Buffer.concat(out).toString()) : fail(new Error('옛 키로 열지 못했다')),
      )
      // 먼저 끝나면 쓰기가 실패한다. 결과는 종료 코드로 본다.
      c.stdin.on('error', () => undefined)
      c.stdin.end(data)
    })
}
