// Answers `pitter capture menu`. Builds the same entries with sample values instead of reading the live menu, so device names and pages never appear.
import type { CaptureMenu, MenuLine } from '@pitter/protocol'
import { Menu, type MenuItem, type MenuItemConstructorOptions } from 'electron'
import { pageMenu, type PageMenuActions } from './browser-menu.js'
import { menuTemplate } from './menu.js'
import { trayTemplate } from './tray.js'

const nothing = () => {}
const NO_ACTIONS: PageMenuActions = {
  back: nothing,
  forward: nothing,
  reload: nothing,
  replace: nothing,
  learn: nothing,
  openTab: nothing,
  external: nothing,
  copy: nothing,
  copyImage: nothing,
  saveImage: nothing,
  search: nothing,
  print: nothing,
  inspect: nothing,
}

const line = (i: MenuItem): MenuLine => {
  // Electron sets the shortcut of role-only items separately.
  const keys =
    i.accelerator ?? (i as { getDefaultRoleAccelerator?(): string | undefined }).getDefaultRoleAccelerator?.()
  return {
    label: i.label,
    ...(keys ? { keys } : {}),
    enabled: i.enabled,
    ...(i.type === 'checkbox' || i.type === 'radio' ? { checked: i.checked } : {}),
    ...(i.submenu ? { items: lines(i.submenu.items) } : {}),
  }
}
const lines = (items: MenuItem[]) => items.filter((i) => i.visible && i.type !== 'separator').map(line)
/** Builds the menu without showing it. Electron fills in the labels of role-only items. */
const list = (template: MenuItemConstructorOptions[]) => lines(Menu.buildFromTemplate(template).items)

function pageCases(ko: boolean): MenuLine[] {
  const L = (k: string, e: string) => (ko ? k : e)
  const can = {
    canUndo: true,
    canRedo: true,
    canCut: true,
    canCopy: true,
    canPaste: true,
    canDelete: true,
    canSelectAll: true,
    canEditRichly: true,
  }
  const empty: Parameters<typeof pageMenu>[0] = {
    isEditable: false,
    linkURL: '',
    srcURL: '',
    mediaType: 'none',
    hasImageContents: false,
    selectionText: '',
    misspelledWord: '',
    dictionarySuggestions: [],
    editFlags: can,
    pageURL: 'https://example.com/',
  }
  const at: [string, Partial<typeof empty>][] = [
    [L('빈 곳', 'Empty area'), {}],
    [L('링크', 'Link'), { linkURL: 'https://example.com/link' }],
    [L('그림', 'Image'), { mediaType: 'image', srcURL: 'https://example.com/a.png', hasImageContents: true }],
    [L('입력칸', 'Text field'), { isEditable: true }],
    [L('선택한 글', 'Selected text'), { selectionText: L('선택한 글', 'selected text') }],
  ]
  return at.map(([label, p]) => ({
    label,
    enabled: true,
    items: list(
      pageMenu({ ...empty, ...p }, { ko, canGoBack: true, canGoForward: true, search: 'google' }, NO_ACTIONS),
    ),
  }))
}

/** update tells whether this app can check for updates. If not, the real menu has no such entry either. */
export const captureMenus =
  (update: boolean) =>
  (which: CaptureMenu, lang: 'ko' | 'en'): MenuLine[] => {
    const ko = lang === 'ko'
    const check = update ? nothing : undefined
    if (which === 'page') return pageCases(ko)
    if (which === 'app') return list(menuTemplate(nothing, ko, { browser: true, update: check }))
    return list(
      trayTemplate({ ko, open: nothing, quit: nothing, hosts: async () => [], update: check }, [
        { name: ko ? '예시 맥' : 'Example Mac', state: 'connected' },
        { name: ko ? '예시 PC' : 'Example PC', state: 'disconnected' },
      ]),
    )
  }
