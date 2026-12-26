import { importKeys, exportKeys } from '../src/settings/shortcut-file.js'
import { expect, test } from 'vitest'
import {
  actions,
  agentActions,
  combos,
  defaults,
  conflictOf,
  matchesKey,
  normalizeKey,
} from '../src/settings/bindings.js'

test('leaves every agent command unassigned by default and reads existing keys as they are', () => {
  const base = defaults(true)
  expect(new Set(actions).size).toBe(actions.length)
  expect(agentActions).toHaveLength(47)
  expect(agentActions.every((key) => base[key] === '')).toBe(true)
  expect(combos(base.findFile)).toEqual(['Meta+KeyP'])
  expect(matchesKey('findFile', 'Meta+KeyP Alt+KeyP', 'Alt+KeyP')).toBe(true)
})
test('detects conflicts between number shortcuts and ordinary shortcuts from both sides', () => {
  const base = defaults(false)
  base.tabIndex = normalizeKey('tabIndex', 'Control+Digit4')
  expect(matchesKey('tabIndex', base.tabIndex, 'Control+Digit9')).toBe(true)
  expect(matchesKey('tabIndex', base.tabIndex, 'Control+Digit0')).toBe(false)
  base.files = 'Alt+KeyU Control+Digit7'
  expect(conflictOf(base, 'tabIndex', base.tabIndex)).toBe('files')
  expect(conflictOf(base, 'files', base.files)).toBe('tabIndex')
})

test('checks per-OS overrides, reserved keys, unsupported commands and conflicts', () => {
  const base = defaults(true)
  const raw = JSON.stringify({
    keybindings: {
      'tab.newTerminal': false,
      'tab.newAgent.codex': ['Mod+Alt+U', 'Ctrl+Shift+U'],
      'tab.close': 'Mod+W',
      'tab.newAgent.unknown': 'Alt+X',
      'tab.selectByIndex': 'Alt+4',
      'tab.moveLeft': 'Alt+9',
    },
    platforms: { darwin: { 'tab.newTerminal': '⌘+⌥+T' } },
  })
  const { next, skipped, conflicts } = importKeys(raw, base, 'darwin')
  expect(next.newTerm).toBe('Meta+Alt+KeyT')
  expect(next['tab.newAgent.codex']).toBe('Meta+Alt+KeyU Control+Shift+KeyU')
  expect(skipped).toEqual(['tab.close', 'tab.newAgent.unknown'])
  expect(conflicts).toEqual(expect.arrayContaining(['tabIndex', 'moveTabLeft']))
  expect(importKeys(raw, defaults(false), 'linux').next.newTerm).toBe('')
  expect(importKeys(exportKeys(next), base, 'darwin').next).toEqual(next)
  expect(() => importKeys('{"version":2}', base, 'linux')).toThrow()
})
test('the editor and terminal may share a key, but it conflicts with global commands', () => {
  const base = defaults(true)
  const { next, conflicts, skipped } = importKeys(
    JSON.stringify({
      keybindings: {
        'editor.find': 'Mod+F',
        'terminal.search': 'Mod+F',
        'terminal.copySelection': 'Mod+C',
        'terminal.paste': 'Mod+V',
      },
    }),
    base,
    'darwin',
  )
  expect(skipped).toEqual([])
  expect(conflicts).toEqual([])
  expect(conflictOf(next, 'terminalFind', next.terminalFind)).toBeUndefined()
  expect(conflictOf(next, 'newMenu', next.terminalFind)).toBe('editorFind')
  expect(conflictOf(next, 'terminalClear', next.terminalFind)).toBe('terminalFind')
  expect(importKeys(exportKeys(next), base, 'darwin').next).toEqual(next)
})
