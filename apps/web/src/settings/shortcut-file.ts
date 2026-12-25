import { parseKeybinding } from '@pitter/orca-client/agent-names'
import mapping from './shortcut-map.json'
import {
  actions,
  agentActions,
  chord,
  combos,
  conflictOf,
  defaults,
  indexed,
  normalizeKey,
  reserved,
  type Action,
  type Bindings,
} from './bindings.js'

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
export function exportKeys(keys: Bindings) {
  const keybindings = Object.fromEntries(
    actions.map((key) => [key, combos(keys[key]).map((v) => v.replace(/Key([A-Z])$|Digit([0-9])$/, '$1$2'))]),
  )
  return JSON.stringify({ version: 1, format: 'pitter', keybindings }, null, 2)
}
const fromOrca = new Map<string, string>([...Object.entries(mapping), ...agentActions.map((id) => [id, id] as const)])
function keyCode(key: string) {
  return /^[A-Z]$/.test(key) ? 'Key' + key : /^[0-9]$/.test(key) ? 'Digit' + key : key
}
function parseList(key: Action, list: unknown[], base: Bindings, mac: boolean) {
  const result = new Set<string>()
  let valid = true
  for (const item of list) {
    const p = typeof item === 'string' && item.length <= 128 ? parseKeybinding(item) : null
    if (!p || p.doubleTapModifier || (p.mod && (p.control || p.meta)) || (indexed(key) && !/^[1-9]$/.test(p.key))) {
      valid = false
      break
    }
    const code = keyCode(p.key)
    const value = chord({
      code,
      ctrlKey: p.control || (p.mod && !mac),
      metaKey: p.meta || (p.mod && mac),
      altKey: p.alt,
      shiftKey: p.shift,
    })
    if (!value || reserved(key, value, base[key], mac)) {
      valid = false
      break
    }
    result.add(normalizeKey(key, value))
  }
  const value = [...result].join(' ')
  return valid && value.length < 4096 ? value : undefined
}
function keyDocument(raw: string, platform: 'darwin' | 'linux' | 'win32') {
  const doc: unknown = JSON.parse(raw)
  if (
    !object(doc) ||
    (doc.version !== undefined && doc.version !== 1) ||
    (doc.format !== undefined && doc.format !== 'pitter')
  )
    throw Error()
  const common = 'keybindings' in doc ? doc.keybindings : doc
  const platforms = 'platforms' in doc ? doc.platforms : {}
  if (!object(common) || !object(platforms)) throw Error()
  const overrides = platform in platforms ? platforms[platform] : {}
  if (!object(overrides)) throw Error()
  return { doc, common, overrides }
}
export function importKeys(raw: string, current: Bindings, platform: 'darwin' | 'linux' | 'win32') {
  const { doc, common, overrides } = keyDocument(raw, platform)
  const mac = platform === 'darwin'
  const base = defaults(mac)
  const next = { ...current }
  const skipped: string[] = []
  for (const [id, input] of Object.entries({ ...common, ...overrides })) {
    if (['version', 'format', '$schema', 'platforms', 'migrations'].includes(id)) continue
    const mapped: string | undefined = doc.format === 'pitter' ? id : fromOrca.get(id)
    const key = actions.find((k) => k === mapped)
    const list = input === null || input === false ? [] : Array.isArray(input) ? input : [input]
    if (!key || list.length > 128) {
      skipped.push(id)
      continue
    }
    const value = parseList(key, list, base, mac)
    if (value !== undefined) next[key] = value
    else skipped.push(id)
  }
  const changes = actions.filter((k) => current[k] !== next[k])
  const conflicts = changes.map((key) => conflictOf(next, key, next[key])).filter((k): k is Action => !!k)
  return { next, changes, skipped, conflicts }
}
