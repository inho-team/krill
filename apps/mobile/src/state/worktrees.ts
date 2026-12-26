import { needsForce, type RemovalCheck } from '@pitter/protocol'

/**
 * A marker that makes a repeated request create only one. It is not a security value; it only has to be unique.
 * The server accepts only the UUID form.
 */
export function newRequestId(random: () => number = Math.random): string {
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(random() * 16).toString(16)).join('')
  const variant = (8 + Math.floor(random() * 4)).toString(16)
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`
}

export type Loss =
  { kind: 'changes' | 'localOnly' | 'unpushed'; n: number } | { kind: 'unknown' | 'noUpstream' | 'detached' }

/** What deleting would lose. If the branch is kept, no commits are lost. */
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

/** Whether it can be deleted from the phone. If something would be lost, delete it on a computer that can open the admin lock. */
export const removableHere = (c: RemovalCheck, deleteBranch: boolean): boolean => !needsForce(c, deleteBranch)
