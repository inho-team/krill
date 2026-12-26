import { suggestionRules } from '@pitter/orca-client/plugin-catalog'
import type { PluginPage } from '@pitter/protocol'
import { expect, test, vi, afterEach } from 'vitest'
import { loadSuggestions, matchPlugin, official, syncSuggestions } from '../src/settings/plugin-suggestions.js'

const source = {
  id: 'official',
  url: 'https://github.com/example/catalog.git',
  ref: 'main',
  name: 'Demo',
  official: true,
  stale: false,
}
const page: PluginPage = { page: 'plugins', enabled: true, catalogs: [source], items: [] }
const signal = new AbortController().signal
afterEach(() => vi.unstubAllGlobals())

test('applies the Orca extension detection and latest-256 rules and refuses a bad blocklist', async () => {
  const rules = await suggestionRules()
  expect(['.env', 'a/archive.TAR.GZ', 'x.y\\file.C++', 'z.', 'file.#a'].map(rules.fileTypeOfPath)).toEqual([
    null,
    'gz',
    'c++',
    null,
    null,
  ])
  const hidden = Array.from({ length: 260 }, (_, i) => String(i))
  const options = rules.normalizePluginFileTypeSuggestionSettings({
    pluginDismissedFileTypes: [...hidden, 'bad.', '0', '0'],
  })
  expect(options.pluginDismissedFileTypes).toEqual([...hidden.slice(5), '0'])
  expect(() => rules.blockedKeys({ version: 2, plugins: [] })).toThrow()
  expect(() => rules.blockedKeys({ version: 1, generatedAt: '2999-01-01T00:00:00Z', plugins: [] })).toThrow()
})
test('kept per device, and makes no request for unofficial or old lists or when the system is off', async () => {
  const get = vi.fn()
  vi.stubGlobal('fetch', get)
  for (const invalid of [
    { ...page, enabled: false },
    { ...page, catalogs: [{ ...source, official: false }] },
    { ...page, catalogs: [{ ...source, stale: true }] },
  ]) {
    expect(official(invalid)).toBeUndefined()
    await syncSuggestions('h1', invalid, signal)
    await loadSuggestions('h1', signal)
  }
  await syncSuggestions('h1', page, signal)
  await loadSuggestions('h2', signal)
  expect(get).not.toHaveBeenCalled()
})
test('leaves disabled installs out of suggestions, and tells editors, syntax highlighting and hidden types apart', async () => {
  const entry = { id: 'demo.syntax', types: [], categories: [], fileTypes: ['md'], editorFileTypes: [] }
  const editor = { ...entry, id: 'demo.editor', editorFileTypes: ['md'] }
  const state = {
    rules: await suggestionRules(),
    options: {},
    catalog: source,
    skipped: new Set<string>(),
    installed: new Set<string>(),
    entries: [entry, editor],
  }
  expect(matchPlugin(state, 'md', false)).toBe(entry)
  expect(matchPlugin(state, 'md', true)).toBe(editor)
  expect(matchPlugin({ ...state, installed: new Set([editor.id]) }, 'md', false)).toBeUndefined()
  expect(matchPlugin({ ...state, installed: new Set([entry.id]) }, 'md', true)).toBe(editor)
  expect(matchPlugin({ ...state, options: { pluginFileTypeSuggestions: false } }, 'md', true)).toBeUndefined()
  expect(matchPlugin({ ...state, options: { pluginDismissedFileTypes: ['md'] } }, 'md', false)).toBeUndefined()
  expect(matchPlugin({ ...state, skipped: new Set(['md']) }, 'md', false)).toBeUndefined()
})
