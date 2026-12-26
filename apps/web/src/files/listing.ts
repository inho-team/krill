import type { FolderListing, RemoteEntry } from '@pitter/protocol'

/** Links count as what they point to. One that points to a folder can be entered. */
export const isFolder = (e: RemoteEntry) => e.kind === 'dir' || (e.kind === 'link' && e.target === 'dir')
export const isFile = (e: RemoteEntry) => e.kind === 'file' || (e.kind === 'link' && e.target === 'file')

/** Folders come first, and numbers in names compare as numbers. */
export function shownEntries(list: RemoteEntry[], hidden: boolean): RemoteEntry[] {
  const by = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  return list
    .filter((e) => hidden || !e.name.startsWith('.'))
    .toSorted((a, b) => Number(isFolder(b)) - Number(isFolder(a)) || by.compare(a.name, b.name))
}

/** A path inside the folder. Windows paths are joined with their own separator. */
export function childOf(folder: string, name: string): string {
  const sep = /^[A-Za-z]:|^\\\\/.test(folder) ? '\\' : '/'
  return folder.endsWith(sep) ? folder + name : folder + sep + name
}

/** The selected names. Extends from anchor to cursor. */
export type Selection = { names: ReadonlySet<string>; anchor?: string | undefined; cursor?: string | undefined }
export const NOTHING: Selection = { names: new Set() }

export const only = (name: string): Selection => ({ names: new Set([name]), anchor: name, cursor: name })

export function toggled(s: Selection, name: string): Selection {
  const names = new Set(s.names)
  if (!names.delete(name)) names.add(name)
  return { names, anchor: name, cursor: name }
}

export function extended(s: Selection, order: string[], name: string): Selection {
  const from = order.indexOf(s.anchor ?? name)
  const to = order.indexOf(name)
  if (from < 0 || to < 0) return only(name)
  return { names: new Set(order.slice(Math.min(from, to), Math.max(from, to) + 1)), anchor: order[from], cursor: name }
}

/** Leaves out names missing from the newly read list. */
export function kept(s: Selection, order: string[]): Selection {
  const there = new Set(order)
  const has = (name: string | undefined) => (name !== undefined && there.has(name) ? name : undefined)
  return { names: new Set([...s.names].filter((n) => there.has(n))), anchor: has(s.anchor), cursor: has(s.cursor) }
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
export function sizeText(bytes: number): string {
  let n = bytes
  let u = 0
  while (n >= 1024 && u < UNITS.length - 1) {
    n /= 1024
    u++
  }
  return `${u === 0 || n >= 100 ? Math.round(n) : n.toFixed(1)} ${UNITS[u]}`
}

/** 0o755 → rwxr-xr-x */
export const modeText = (mode: number) => [...'rwxrwxrwx'].map((c, i) => (mode & (1 << (8 - i)) ? c : '-')).join('')

export type Side = 'local' | 'remote'
export type Loaded = { listing?: FolderListing; error?: unknown; loading: boolean }
