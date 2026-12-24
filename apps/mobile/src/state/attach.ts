import { ATTACH_MAX_BYTES, ATTACH_MAX_FILES, ATTACH_MAX_TOTAL_BYTES } from '@pitter/protocol'

/** 보내기 전에 골라 둔 파일. 크기를 모르면 컴퓨터가 받을 때 확인한다. */
export type Picked = { key: string; uri: string; name: string; size?: number }

export type Refused = 'count' | 'size' | 'total'

/**
 * 고른 파일을 한도 안에서 더한다. 넘는 것은 빼고 까닭을 하나 알린다.
 * 한도는 컴퓨터의 orca와 같다: 하나 50MB, 한 번에 20개, 모두 합쳐 64MB.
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

/** 서버가 올린 파일에 준 답에서 id를 꺼낸다. 아니면 서버가 적은 까닭이다. */
export function heldId(status: number, body: string): { id: string } | { why: string } {
  let v: unknown
  try {
    v = JSON.parse(body)
  } catch {
    v = undefined
  }
  const o = typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {}
  if (status >= 200 && status < 300 && typeof o.id === 'string') return { id: o.id }
  return { why: typeof o.message === 'string' ? o.message : '' }
}
