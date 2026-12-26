import { serverText } from '../i18n/server-text'
import { ATTACH_MAX_BYTES, ATTACH_MAX_FILES, ATTACH_MAX_TOTAL_BYTES } from '@pitter/protocol'

/** A file chosen before sending. If the size is unknown, the computer checks it on receipt. */
export type Picked = { key: string; uri: string; name: string; size?: number }

export type Refused = 'count' | 'size' | 'total'

/**
 * Adds chosen files within the limits. Those over are left out, and one reason is reported.
 * The limits are the same as orca's on the computer: 50MB each, 20 at a time, 64MB in total.
 */
export function addPicked(now: Picked[], more: Picked[]): { picked: Picked[]; refused?: Refused } {
  const picked = [...now]
  let total = picked.reduce((n, p) => n + (p.size ?? 0), 0)
  let refused: Refused | undefined
  for (const p of more) {
    const size = p.size ?? 0
    if (picked.length >= ATTACH_MAX_FILES) refused ??= 'count'
    else if (size > ATTACH_MAX_BYTES) refused ??= 'size'
    else if (total + size > ATTACH_MAX_TOTAL_BYTES) refused ??= 'total'
    else {
      picked.push(p)
      total += size
    }
  }
  return { picked, ...(refused ? { refused } : {}) }
}

/** Takes the id from the server's reply to an uploaded file. Otherwise it is the reason the server wrote. */
export function heldId(status: number, body: string): { id: string } | { why: string } {
  let v: unknown
  try {
    v = JSON.parse(body)
  } catch {
    v = undefined
  }
  const o = typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {}
  if (status >= 200 && status < 300 && typeof o.id === 'string') return { id: o.id }
  return { why: typeof o.message === 'string' ? serverText(o.message) : '' }
}
