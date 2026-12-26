import { suggestionRules, type PluginListing, type SuggestionOptions } from '@pitter/orca-client/plugin-catalog'
import type { PluginPage } from '@pitter/protocol'
import { createContext, useSyncExternalStore } from 'react'
import { fetchListings, fetchRevocations, type CatalogSource } from './plugin-catalog.js'

export type ReviewPlugin = { host: string; catalog: string; id: string; extension: string; editorOnly: boolean }
export const ReviewContext = createContext<((item: ReviewPlugin) => void) | undefined>(undefined)
type Rules = Awaited<ReturnType<typeof suggestionRules>>
type Cache = {
  rules: Rules
  options: SuggestionOptions
  skipped: Set<string>
  entries?: PluginListing[]
  catalog?: CatalogSource
  installed: Set<string>
  unsaved?: boolean
}
const byHost = new Map<string, Cache>()
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
function update(host: string, state: Cache) {
  byHost.set(host, state)
  listeners.forEach((fn) => fn())
}
export function useSuggestions(host: string) {
  return useSyncExternalStore(subscribe, () => byHost.get(host))
}
function key(host: string) {
  return 'pitter.pluginSuggestions.v1.' + host
}
export function official(page: PluginPage) {
  return page.enabled ? page.catalogs.find((c) => c.official && !c.stale) : undefined
}
function sameSource(a?: CatalogSource, b?: CatalogSource) {
  return !!a && !!b && a.id === b.id && a.url === b.url && a.ref === b.ref
}

export async function syncSuggestions(host: string, page: PluginPage, signal: AbortSignal) {
  const rules = await suggestionRules()
  if (signal.aborted) return
  const prev = byHost.get(host)
  let options = prev?.options
  if (!options) {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(key(host)) ?? '{}')
      if (raw && typeof raw === 'object') options = rules.normalizePluginFileTypeSuggestionSettings({ ...raw })
    } catch {
      /* In a private window, kept only in the current window. */
    }
  }
  const catalog = official(page)
  update(host, {
    ...prev,
    rules,
    options: options ?? {},
    catalog,
    skipped: prev?.skipped ?? new Set(),
    installed: new Set(page.items.map((i) => i.id)),
    entries: sameSource(prev?.catalog, catalog) ? prev?.entries : undefined,
  })
}

export function setOptions(host: string, patch: SuggestionOptions) {
  const state = byHost.get(host)
  if (!state) return
  const options = state.rules.normalizePluginFileTypeSuggestionSettings({ ...state.options, ...patch })
  let unsaved = false
  try {
    localStorage.setItem(key(host), JSON.stringify(options))
  } catch {
    unsaved = true
  }
  update(host, {
    ...state,
    options,
    unsaved,
    skipped: patch.pluginDismissedFileTypes?.length === 0 ? new Set() : state.skipped,
  })
}
export function skip(host: string, extension: string) {
  const state = byHost.get(host)
  if (state) update(host, { ...state, skipped: new Set([...state.skipped, extension]) })
}
export async function loadSuggestions(host: string, signal: AbortSignal) {
  const state = byHost.get(host)
  if (!state?.catalog || state.options.pluginFileTypeSuggestions === false) return
  const catalog = state.catalog
  update(host, { ...state, entries: undefined })
  const [list, denied] = await Promise.all([fetchListings(catalog, signal), fetchRevocations(signal)])
  const blocked = new Set(state.rules.blockedKeys(denied))
  const current = byHost.get(host)
  if (signal.aborted || !current || !sameSource(current.catalog, catalog)) return
  update(host, { ...current, entries: list.filter((p) => p.fileTypes.length && !blocked.has(p.id)) })
}

export function matchPlugin(state: Cache, extension: string, editorOnly: boolean) {
  if (
    !state.catalog ||
    !state.entries ||
    state.options.pluginFileTypeSuggestions === false ||
    state.options.pluginDismissedFileTypes?.includes(extension) ||
    state.skipped.has(extension)
  )
    return
  const rows = state.entries.filter(
    (p) => p.fileTypes.includes(extension) && (!editorOnly || p.editorFileTypes.includes(extension)),
  )
  if (rows.some((p) => state.installed.has(p.id))) return
  return rows[0]
}

export function validReview(host: string, page: PluginPage, item?: ReviewPlugin) {
  const state = byHost.get(host)
  if (
    !item ||
    item.host !== host ||
    !state ||
    !sameSource(state.catalog, official(page)) ||
    item.catalog !== state.catalog?.id
  )
    return
  const current = matchPlugin(
    { ...state, installed: new Set(page.items.map((p) => p.id)) },
    item.extension,
    item.editorOnly,
  )
  return current?.id === item.id ? item : undefined
}
