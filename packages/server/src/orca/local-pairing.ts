import { execFile } from 'node:child_process'

const orcaCli = () => process.env.PITTER_ORCA_CLI ?? 'orca'

/** orca 명령을 돌려 표준 출력을 받는다. 출력에 코드가 있을 수 있어 오류에는 첫 줄만 담는다. */
const orca = (args: string[], cli = orcaCli()): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(cli, args, { timeout: 30_000 }, (error, stdout) => {
      if (error) reject(new Error(`orca ${args[0]} 실행 실패: ${error.message.split('\n')[0]}`))
      else resolve(stdout)
    })
  })

async function pair(cli: string | undefined, ...more: string[]): Promise<{ code: string; deviceId?: string }> {
  const stdout = await orca(['pair', '--address', '127.0.0.1', ...more, '--json'], cli)
  // JSON 오류 문구에는 읽던 글(코드)이 섞인다. 이유를 나누지 않는다.
  const { result } = ((): { result?: { pairingUrl?: string; deviceId?: string } } => {
    try {
      return JSON.parse(stdout) as never
    } catch {
      return {}
    }
  })()
  if (!result?.pairingUrl) throw new Error('orca pair 출력을 읽을 수 없다.')
  return { code: result.pairingUrl, ...(result.deviceId ? { deviceId: result.deviceId } : {}) }
}

/**
 * 맥북(같은 기기) orca 앱에 페어링 코드를 요청한다(설계 5.1: 127.0.0.1로 페어링).
 * 코드는 메모리에서만 쓰고 출력·기록하지 않는다.
 */
export const localPairingCode = async (cli?: string): Promise<string> => (await pair(cli)).code

/** 앱 조작 권한까지 든 코드. 저장하지 못하면 deviceId로 해제한다. */
export async function localControlPairing(): Promise<{ code: string; deviceId: string }> {
  const { code, deviceId } = await pair(undefined, '--grant-desktop-control')
  if (!deviceId) throw new Error('orca pair 출력에 deviceId가 없다.')
  return { code, deviceId }
}

export const revokeLocalPairing = async (deviceId: string): Promise<void> => {
  await orca(['pair', 'revoke', deviceId])
}
