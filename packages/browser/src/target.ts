import { ActionError } from './errors.js'

export type Target =
  | { by: 'ref'; ref: number }
  | { by: 'role'; role: string; name?: string }
  | { by: 'css'; css: string }
  | { by: 'text'; text: string }

export const squeeze = (s: string) => s.replace(/\s+/g, ' ').trim()

const ROLE = /^([a-z]+)(?:\[name=(.*)\])?$/is

/** 스크립트에 적은 대상을 읽는다. 앞머리 없는 글은 CSS인지 글자인지 알 수 없어 받지 않는다. */
export function parseTarget(s: string): Target {
  const ref = /^(?:@|ref=)([1-9]\d*)$/.exec(s)
  if (ref) return { by: 'ref', ref: Number(ref[1]) }
  if (s.startsWith('text=') && s.slice(5).trim()) return { by: 'text', text: squeeze(s.slice(5)) }
  if (s.startsWith('loc=css:') && s.slice(8).trim()) return { by: 'css', css: s.slice(8).trim() }
  const role = s.startsWith('loc=role:') ? ROLE.exec(s.slice(9)) : null
  if (role) {
    const name = role[2] === undefined ? undefined : squeeze(unquote(role[2]))
    if (name !== '') return { by: 'role', role: role[1]!, ...(name === undefined ? {} : { name }) }
  }
  throw new ActionError(
    'bad_request',
    `모르는 대상이다: ${s.slice(0, 100)}. @3, loc=role:button[name=저장], loc=css:#id, text=글자 중 하나로 적는다.`,
  )
}

function unquote(s: string): string {
  const t = s.trim()
  if (!/^".*"$/s.test(t)) return t
  try {
    return String(JSON.parse(t))
  } catch {
    return t.slice(1, -1)
  }
}
