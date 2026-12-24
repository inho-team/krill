import { needsForce, type RemovalCheck } from '@pitter/protocol'

/**
 * 같은 요청을 다시 보내도 한 번만 만들게 하는 표. 보안에 쓰는 값이 아니라 겹치지 않으면 된다.
 * 서버가 UUID 모양만 받는다.
 */
export function newRequestId(random: () => number = Math.random): string {
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(random() * 16).toString(16)).join('')
  const variant = (8 + Math.floor(random() * 4)).toString(16)
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`
}

export type Loss =
  { kind: 'changes' | 'localOnly' | 'unpushed'; n: number } | { kind: 'unknown' | 'noUpstream' | 'detached' }

/** 지우면 사라지는 것. 브랜치를 남기면 커밋은 잃지 않는다. */
export function losses(c: RemovalCheck, deleteBranch: boolean): Loss[] {
  const out: Loss[] = []
  if (c.changes > 0) out.push({ kind: 'changes', n: c.changes })
  if (c.localOnly && c.localOnly.count > 0) out.push({ kind: 'localOnly', n: c.localOnly.count })
  if (!c.complete || !c.localOnly || !c.localOnly.complete) out.push({ kind: 'unknown' })
  if (c.branch === null) {
    if (c.unpushed !== 0) out.push({ kind: 'detached' })
  } else if (deleteBranch) {
    if (c.unpushed === null) out.push({ kind: 'noUpstream' })
    else if (c.unpushed > 0) out.push({ kind: 'unpushed', n: c.unpushed })
  }
  return out
}

/** 폰에서 지워도 되는지. 잃을 것이 있으면 관리 잠금을 풀 수 있는 컴퓨터에서 지운다. */
export const removableHere = (c: RemovalCheck, deleteBranch: boolean): boolean => !needsForce(c, deleteBranch)
