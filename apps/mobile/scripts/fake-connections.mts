// 시험용 서버가 붙을 SSH 서버. 접속과 인증은 진짜이고, 셸은 시험용 서버의 셸을 쓴다.
import type { ConnectionCreate } from '@pitter/protocol'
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

/**
 * 연결 네 개를 만든다. 개발 서버는 비밀번호(pitter)를 묻고, 인증 코드 서버는 코드(123456)를 묻는다. 운영 서버는
 * 비밀번호를 저장해 두었고 관리 잠금을 풀어야 열린다. 꺼진 서버는 연결을 거절한다.
 */
export async function seedConnections(call: Call, shell: NonNullable<FakeSshdOptions['shell']>) {
  const main: FakeSshdOptions = { password: PASSWORD, shell }
  let sshd: FakeSshd = await startFakeSshd(main)
  const codes = await startFakeSshd({ code: CODE, methods: ['keyboard-interactive'], shell })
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
