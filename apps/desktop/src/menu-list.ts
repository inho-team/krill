// `pitter capture menu`의 답. 켜 둔 메뉴를 읽지 않고 같은 항목을 예시 값으로 만들어, 기기 이름과 보던 페이지가 나오지 않는다.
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
  // 역할만 준 항목의 단축키는 Electron이 따로 정한다.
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
/** 만들기만 하고 띄우지 않는다. 역할만 준 항목의 이름은 Electron이 채운다. */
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

/** update는 이 앱이 새 판을 확인할 수 있는지다. 확인할 수 없으면 실제 메뉴에도 항목이 없다. */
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
