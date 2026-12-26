import type { MenuLine } from '@pitter/protocol'
import type { MenuItemConstructorOptions } from 'electron'
import { expect, test, vi } from 'vitest'

// Checks that menus are built but never shown. capture-cli.test.ts checks role-only labels in the built app.
const build = vi.hoisted(() => (template: MenuItemConstructorOptions[]): object => ({
  items: template.map((i) => ({
    label: i.label ?? `role:${i.role ?? i.type}`,
    type: i.type ?? 'normal',
    enabled: i.enabled ?? true,
    visible: true,
    checked: i.checked ?? false,
    accelerator: i.accelerator,
    submenu: Array.isArray(i.submenu) ? build(i.submenu) : undefined,
    click: () => {
      throw new Error('a menu item was clicked')
    },
  })),
}))
vi.mock('electron', () => ({
  Menu: { buildFromTemplate: build },
  BrowserWindow: class {},
  Tray: class {
    constructor() {
      throw new Error('a tray was created')
    }
  },
  nativeImage: {},
}))
const { captureMenus } = await import('../src/menu-list.js')

const names = (all: MenuLine[]): unknown[] => all.map((m) => (m.items ? [m.label, names(m.items)] : m.label))
const TABLE = 'The menu changed. Update this list, and check the manual entries in scripts/cli-parity.json.'

test('app menu', () => {
  const app = captureMenus(true)('app', 'en')
  expect(names(app), TABLE).toEqual([
    [
      'Pitter',
      [
        'About Pitter',
        'Check for Updates…',
        'Settings…',
        'Hide Pitter',
        'role:hideOthers',
        'role:unhide',
        'Quit Pitter',
      ],
    ],
    ['File', ['New Terminal', 'New Browser Tab', 'Reopen Closed Browser Tab', 'Go to…', 'Close Tab']],
    'role:editMenu',
    ['View', ['Reload', 'Reload Pitter Window', 'role:toggleDevTools', 'role:togglefullscreen']],
    'role:windowMenu',
  ])
  expect(app[0]!.items![2]).toEqual({ label: 'Settings…', keys: 'CmdOrCtrl+,', enabled: true })
  // An app that cannot check for updates has no such entry in the real menu either.
  expect(captureMenus(false)('app', 'en')[0]!.items!.map((i) => i.label)).not.toContain('Check for Updates…')
  expect(captureMenus(true)('app', 'ko')[0]!.items![2]!.label).toBe('설정…')
})

test('tray menu shows sample devices', () => {
  expect(names(captureMenus(true)('tray', 'en')), TABLE).toEqual([
    'Open Pitter',
    'Check for Updates…',
    '● Example Mac — Connected',
    '○ Example PC — Disconnected',
    'Quit',
  ])
})

test('context menu depends on the clicked place', () => {
  const page = Object.fromEntries(
    captureMenus(true)('page', 'en').map((m) => [m.label, m.items!.map((i) => i.label)] as const),
  )
  expect(page, TABLE).toEqual({
    'Empty area': ['Back', 'Forward', 'Reload', 'Print…', 'Open Page in Default Browser', 'Copy Page URL', 'Inspect'],
    Link: ['Open Link in New Tab', 'Open Link in Default Browser', 'Copy Link Address', 'Inspect'],
    Image: ['Open Image in New Tab', 'Save Image', 'Copy Image', 'Copy Image Address', 'Inspect'],
    'Text field': ['Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Paste and Match Style', 'Select All', 'Inspect'],
    'Selected text': ['Copy', 'Search Google for “selected text”', 'Inspect'],
  })
})
