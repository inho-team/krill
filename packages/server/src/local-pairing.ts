import { execFile } from 'node:child_process'

/**
 * 맥북(같은 기기) orca 앱에 페어링 코드를 요청한다(설계 5.1: 127.0.0.1로 페어링).
 * 코드는 메모리에서만 쓰고 출력·기록하지 않는다.
 */
export function localPairingCode(orcaCli = process.env.KRILL_ORCA_CLI ?? 'orca'): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(orcaCli, ['pair', '--address', '127.0.0.1', '--json'], { timeout: 30_000 }, (error, stdout) => {
      if (error) {
        reject(new Error(`orca pair 실행 실패: ${error.message.split('\n')[0]}`))
        return
      }
      try {
        const code = (JSON.parse(stdout) as { result?: { pairingUrl?: string } }).result?.pairingUrl
        if (!code) throw new Error('pairingUrl 없음')
        resolve(code)
      } catch (e) {
        reject(new Error(`orca pair 출력을 읽을 수 없다: ${(e as Error).message}`))
      }
    })
  })
}
