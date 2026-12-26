import { ActionError } from './errors.js'

export type Target =
  | { by: 'ref'; ref: number }
  | { by: 'role'; role: string; name?: string }
  | { by: 'css'; css: string }
  | { by: 'text'; text: string }

export const squeeze = (s: string) => s.replace(/\s+/g, ' ').trim()

const ROLE = /^([a-z]+)(?:\[name=(.*)\])?$/is

/** Reads a target written in a script. Text without a prefix could be CSS or page text, so it is not accepted. */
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
    `Unknown target: ${s.slice(0, 100)}. Write one of @3, loc=role:button[name=Save], loc=css:#id, text=words.`,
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
