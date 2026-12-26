import { createHash } from 'node:crypto'
import type { HostKey } from '@pitter/protocol'

/** Gets the algorithm name and fingerprint from the public key blob that SSH gives. The fingerprint equals the SHA256 value of `ssh-keygen -lf`. */
export function hostKeyOf(raw: Buffer): HostKey {
  const length = raw.length >= 4 ? raw.readUInt32BE(0) : 0
  if (length < 1 || length > 100 || raw.length < 4 + length) throw new Error('Cannot read the host key format')
  return {
    algorithm: raw.subarray(4, 4 + length).toString('ascii'),
    fingerprint: `SHA256:${createHash('sha256').update(raw).digest('base64').replace(/=+$/, '')}`,
  }
}

export const sameHostKey = (a: HostKey, b: HostKey) => a.algorithm === b.algorithm && a.fingerprint === b.fingerprint
