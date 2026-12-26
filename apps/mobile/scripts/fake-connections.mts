// The SSH server the test server connects to. The connection and authentication are real; the shell is the test server's.
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Connection, ConnectionCreate, ConnectionResult, Transfer } from '@pitter/protocol'
import {
  newKey,
  startFakeSshd,
  type FakeSshd,
  type FakeSshdOptions,
} from '../../../packages/connections/test/fake-sshd.js'

const PASSWORD = 'pitter'
const CODE = '123456'

type Call = <T>(method: string, path: string, body?: unknown) => Promise<T>

/** The secret box. For testing, it only keeps values reversed in a temporary folder. */
export const fakeSecrets = {
  seal: async (text: string) => Buffer.from(Buffer.from(text).map((b) => b ^ 0x5a)),
  open: async (data: Uint8Array) => Buffer.from(data.map((b) => b ^ 0x5a)).toString(),
}

/** The server's home folder. Holds text, images, hidden files, a folder without permission, and odd names. */
function seedHome(): string {
  const home = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'pitter-fake-home-')))
  const put = (name: string, data: string | Buffer) => fs.writeFileSync(join(home, name), data)
  for (const d of ['www/assets', 'logs', 'empty folder', 'locked folder'])
    fs.mkdirSync(join(home, d), { recursive: true })
  put('nginx.conf', 'server {\n  listen 80;\n  server_name example.com;\n  root /var/www;\n}\n')
  put('.env', 'APP_ENV=test\n')
  put('100% #1 & 메모?.txt', 'odd name\n')
  put('backup.tar.gz', Buffer.alloc(30 * 1024 * 1024, 7))
  put('binary', Buffer.from([0, 1, 2, 255]))
  put('www/index.html', '<!doctype html>\n<h1>Hello</h1>\n')
  for (let i = 1; i <= 12; i++) put(`logs/app-${i}.log`, `line ${i}\n`.repeat(i * 100))
  fs.symlinkSync(join(home, 'www'), join(home, 'current'))
  fs.symlinkSync(join(home, 'none'), join(home, 'broken link'))
  fs.chmodSync(join(home, 'locked folder'), 0)
  return home
}

/**
 * Creates four connections. The development server asks for a password (pitter), and the verification code server asks for a code (123456). The production server
 * has its password saved and opens only with the admin lock open. The stopped server refuses connections.
 */
export async function seedConnections(call: Call, shell: NonNullable<FakeSshdOptions['shell']>) {
  const home = seedHome()
  const main: FakeSshdOptions = { password: PASSWORD, shell, sftp: { dir: home } }
  let sshd: FakeSshd = await startFakeSshd(main)
  const codes = await startFakeSshd({ code: CODE, methods: ['keyboard-interactive'], shell, sftp: { dir: home } })
  const at = { kind: 'ssh', host: '127.0.0.1', user: 'tester', auth: 'password' } as const
  const list: (typeof at & Partial<ConnectionCreate>)[] = [
    { ...at, name: 'Development server', port: sshd.port, color: '#3b82f6' },
    { ...at, name: 'Verification code server', port: codes.port, auth: 'keyboard' as never },
    {
      ...at,
      name: 'Production server',
      port: sshd.port,
      group: 'Service',
      color: '#ef4444',
      production: true,
      secrets: { password: PASSWORD },
    },
    { ...at, name: 'Stopped server', port: 1, group: 'Service' },
  ]
  for (const c of list) await call('POST', '/connections', c)
  return {
    /** Starts uploading 1GB from the computer to the production server. For viewing the transfer screen. */
    sshsend: async () => {
      const prod = (await call<{ connections: Connection[] }>('GET', '/connections')).connections.find(
        (c) => c.production,
      )!
      const opened = await call<ConnectionResult>('POST', `/connections/${prod.id}/files/open`)
      if (opened.state === 'host_key') {
        await call('POST', `/connections/${prod.id}/host-key`, { accept: true, seen: opened.question.seen })
        await call('POST', `/connections/${prod.id}/files/open`)
      }
      const big = join(fs.mkdtempSync(join(tmpdir(), 'pitter-fake-send-')), 'large file.bin')
      fs.closeSync(fs.openSync(big, 'w'))
      fs.truncateSync(big, 1024 ** 3)
      const x = await call<Transfer>('POST', '/transfers', {
        connectionId: prod.id,
        direction: 'up',
        from: [big],
        to: join(home, 'www'),
        onConflict: 'rename',
      })
      return x.id
    },
    /** Pauses all transfers made from the computer. */
    sshpause: async () => {
      for (const x of await call<Transfer[]>('GET', '/transfers'))
        if (x.state === 'running' || x.state === 'waiting')
          await call('POST', `/transfers/${x.id}`, { action: 'pause' })
    },
    /** Someone else edits the server's config file. */
    sshedit: () => fs.appendFileSync(join(home, 'nginx.conf'), '# edited by someone else\n'),
    /** The server drops all connections. */
    sshdrop: () => sshd.drop(),
    /** The server at the same address presents a different host key. */
    sshrekey: async () => {
      const { port } = sshd
      await sshd.stop()
      sshd = await startFakeSshd({ ...main, port, hostKey: newKey() })
    },
  }
}
