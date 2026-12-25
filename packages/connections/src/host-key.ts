import { createHash } from 'node:crypto'
import type { HostKey } from '@pitter/protocol'

/** SSH가 준 공개 키 덩어리에서 알고리즘 이름과 지문을 낸다. 지문은 `ssh-keygen -lf`의 SHA256 값과 같다. */
export function hostKeyOf(raw: Buffer): HostKey {
  const length = raw.length >= 4 ? raw.readUInt32BE(0) : 0
  if (length < 1 || length > 100 || raw.length < 4 + length) throw new Error('호스트 키의 형식을 읽을 수 없다')
  return {
    algorithm: raw.subarray(4, 4 + length).toString('ascii'),
    fingerprint: `SHA256:${createHash('sha256').update(raw).digest('base64').replace(/=+$/, '')}`,
  }
}

export const sameHostKey = (a: HostKey, b: HostKey) => a.algorithm === b.algorithm && a.fingerprint === b.fingerprint
