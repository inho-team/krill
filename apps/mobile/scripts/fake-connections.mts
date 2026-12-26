// 시험용 서버가 붙을 SSH 서버. 접속과 인증은 진짜이고, 셸은 시험용 서버의 셸을 쓴다.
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

/** 비밀값 상자. 시험용이라 임시 폴더에 뒤집어 두기만 한다. */
export const fakeSecrets = {
  seal: async (text: string) => Buffer.from(Buffer.from(text).map((b) => b ^ 0x5a)),
  open: async (data: Uint8Array) => Buffer.from(data.map((b) => b ^ 0x5a)).toString(),
}

/** 서버의 홈 폴더. 글, 그림, 숨김 파일, 권한이 없는 폴더, 특이한 이름을 넣는다. */
function seedHome(): string {
  const home = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'pitter-fake-home-')))
  const put = (name: string, data: string | Buffer) => fs.writeFileSync(join(home, name), data)
  for (const d of ['www/assets', '로그', '빈 폴더', '잠긴 폴더']) fs.mkdirSync(join(home, d), { recursive: true })
  put('nginx.conf', 'server {\n  listen 80;\n  server_name example.com;\n  root /var/www;\n}\n')
  put('.env', 'APP_ENV=test\n')
  put('100% #1 & 메모?.txt', '특이한 이름\n')
  put('backup.tar.gz', Buffer.alloc(30 * 1024 * 1024, 7))
  put('바이너리', Buffer.from([0, 1, 2, 255]))
  put('www/index.html', '<!doctype html>\n<h1>안녕하세요</h1>\n')
  for (let i = 1; i <= 12; i++) put(`로그/app-${i}.log`, `줄 ${i}\n`.repeat(i * 100))
  fs.symlinkSync(join(home, 'www'), join(home, 'current'))
  fs.symlinkSync(join(home, 'none'), join(home, '끊긴 링크'))
  fs.chmodSync(join(home, '잠긴 폴더'), 0)
  return home
}

/**
 * 연결 네 개를 만든다. 개발 서버는 비밀번호(pitter)를 묻고, 인증 코드 서버는 코드(123456)를 묻는다. 운영 서버는
 * 비밀번호를 저장해 두었고 관리 잠금을 풀어야 열린다. 꺼진 서버는 연결을 거절한다.
 */
export async function seedConnections(call: Call, shell: NonNullable<FakeSshdOptions['shell']>) {
  const home = seedHome()
  const main: FakeSshdOptions = { password: PASSWORD, shell, sftp: { dir: home } }
  let sshd: FakeSshd = await startFakeSshd(main)
  const codes = await startFakeSshd({ code: CODE, methods: ['keyboard-interactive'], shell, sftp: { dir: home } })
  const at = { kind: 'ssh', host: '127.0.0.1', user: 'tester', auth: 'password' } as const
  const list: (typeof at & Partial<ConnectionCreate>)[] = [
    { ...at, name: '개발 서버', port: sshd.port, color: '#3b82f6' },
    { ...at, name: '인증 코드 서버', port: codes.port, auth: 'keyboard' as never },
    {
      ...at,
      name: '운영 서버',
      port: sshd.port,
      group: '서비스',
      color: '#ef4444',
      production: true,
      secrets: { password: PASSWORD },
    },
    { ...at, name: '꺼진 서버', port: 1, group: '서비스' },
  ]
  for (const c of list) await call('POST', '/connections', c)
  return {
    /** 컴퓨터에서 운영 서버로 1GB를 올리기 시작한다. 전송 화면을 볼 때 쓴다. */
    sshsend: async () => {
      const prod = (await call<{ connections: Connection[] }>('GET', '/connections')).connections.find(
        (c) => c.production,
      )!
      const opened = await call<ConnectionResult>('POST', `/connections/${prod.id}/files/open`)
      if (opened.state === 'host_key') {
        await call('POST', `/connections/${prod.id}/host-key`, { accept: true, seen: opened.question.seen })
        await call('POST', `/connections/${prod.id}/files/open`)
      }
      const big = join(fs.mkdtempSync(join(tmpdir(), 'pitter-fake-send-')), '큰 파일.bin')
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
    /** 컴퓨터에서 하는 전송을 모두 멈춘다. */
    sshpause: async () => {
      for (const x of await call<Transfer[]>('GET', '/transfers'))
        if (x.state === 'running' || x.state === 'waiting')
          await call('POST', `/transfers/${x.id}`, { action: 'pause' })
    },
    /** 서버의 설정 파일을 다른 사람이 고친다. */
    sshedit: () => fs.appendFileSync(join(home, 'nginx.conf'), '# 다른 사람이 고침\n'),
    /** 서버가 연결을 모두 끊는다. */
    sshdrop: () => sshd.drop(),
    /** 같은 주소의 서버가 다른 호스트 키를 내민다. */
    sshrekey: async () => {
      const { port } = sshd
      await sshd.stop()
      sshd = await startFakeSshd({ ...main, port, hostKey: newKey() })
    },
  }
}
