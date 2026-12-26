// Context menu for pages in my tabs. The layout follows browser-page-context-menu-items.tsx in orca (MIT).
import type { BrowserSearch, ExtensionMenu, ExtensionMenuItem } from '@pitter/protocol'
import type { ContextMenuParams, MenuItemConstructorOptions } from 'electron'

export type PageMenuActions = {
  back(): void
  forward(): void
  reload(): void
  replace(word: string): void
  learn(word: string): void
  /** A new tab opened in the background. */
  openTab(url: string): void
  external(url: string): void
  copy(text: string): void
  copyImage(): void
  saveImage(url: string): void
  search(text: string): void
  print(): void
  inspect(): void
}

const SEARCH_NAMES: Record<BrowserSearch, string> = {
  google: 'Google',
  duckduckgo: 'DuckDuckGo',
  bing: 'Bing',
  kagi: 'Kagi',
}
const LABEL_MAX = 32
const isWeb = (url: string) => /^https?:/i.test(url)

export function pageMenu(
  p: Pick<
    ContextMenuParams,
    | 'isEditable'
    | 'linkURL'
    | 'srcURL'
    | 'mediaType'
    | 'hasImageContents'
    | 'selectionText'
    | 'misspelledWord'
    | 'dictionarySuggestions'
    | 'editFlags'
    | 'pageURL'
  >,
  o: { ko: boolean; canGoBack: boolean; canGoForward: boolean; search: BrowserSearch },
  act: PageMenuActions,
): MenuItemConstructorOptions[] {
  const L = (ko: string, en: string) => (o.ko ? ko : en)
  const sections: MenuItemConstructorOptions[][] = []
  const selection = p.selectionText.trim()
  const f = p.editFlags
  if (p.isEditable) {
    sections.push([
      ...p.dictionarySuggestions.map((word) => ({ label: word, click: () => act.replace(word) })),
      ...(p.misspelledWord
        ? [{ label: L('사전에 추가', 'Add to Dictionary'), click: () => act.learn(p.misspelledWord) }]
        : []),
    ])
    sections.push([
      { role: 'undo', label: L('실행 취소', 'Undo'), enabled: f.canUndo },
      { role: 'redo', label: L('다시 실행', 'Redo'), enabled: f.canRedo },
    ])
    sections.push([
      { role: 'cut', label: L('잘라내기', 'Cut'), enabled: f.canCut },
      { role: 'copy', label: L('복사', 'Copy'), enabled: f.canCopy },
      { role: 'paste', label: L('붙여넣기', 'Paste'), enabled: f.canPaste },
      { role: 'pasteAndMatchStyle', label: L('서식 없이 붙여넣기', 'Paste and Match Style'), enabled: f.canPaste },
      { role: 'selectAll', label: L('모두 선택', 'Select All'), enabled: f.canSelectAll },
    ])
  }
  if (p.linkURL)
    sections.push([
      ...(isWeb(p.linkURL)
        ? [
            { label: L('새 탭에서 링크 열기', 'Open Link in New Tab'), click: () => act.openTab(p.linkURL) },
            {
              label: L('기본 브라우저에서 링크 열기', 'Open Link in Default Browser'),
              click: () => act.external(p.linkURL),
            },
          ]
        : []),
      { label: L('링크 주소 복사', 'Copy Link Address'), click: () => act.copy(p.linkURL) },
    ])
  if (p.mediaType === 'image' && p.srcURL)
    sections.push([
      ...(isWeb(p.srcURL)
        ? [{ label: L('새 탭에서 이미지 열기', 'Open Image in New Tab'), click: () => act.openTab(p.srcURL) }]
        : []),
      { label: L('이미지 저장', 'Save Image'), click: () => act.saveImage(p.srcURL) },
      { label: L('이미지 복사', 'Copy Image'), enabled: p.hasImageContents, click: () => act.copyImage() },
      { label: L('이미지 주소 복사', 'Copy Image Address'), click: () => act.copy(p.srcURL) },
    ])
  if (selection) {
    const flat = selection.replace(/\s+/g, ' ')
    const short = [...flat].length > LABEL_MAX ? `${[...flat].slice(0, LABEL_MAX - 1).join('')}…` : flat
    const site = SEARCH_NAMES[o.search]
    sections.push([
      ...(p.isEditable ? [] : [{ label: L('복사', 'Copy'), click: () => act.copy(p.selectionText) }]),
      {
        label: L(`${site}에서 “${short}” 검색`, `Search ${site} for “${short}”`).replaceAll('&', '&&'),
        click: () => act.search(selection),
      },
    ])
  }
  if (!p.isEditable && !p.linkURL && !(p.mediaType === 'image' && p.srcURL) && !selection) {
    sections.push([
      { label: L('뒤로', 'Back'), enabled: o.canGoBack, click: () => act.back() },
      { label: L('앞으로', 'Forward'), enabled: o.canGoForward, click: () => act.forward() },
      { label: L('새로고침', 'Reload'), click: () => act.reload() },
      { label: L('인쇄…', 'Print…'), click: () => act.print() },
    ])
    if (isWeb(p.pageURL))
      sections.push([
        {
          label: L('기본 브라우저에서 페이지 열기', 'Open Page in Default Browser'),
          click: () => act.external(p.pageURL),
        },
        { label: L('페이지 주소 복사', 'Copy Page URL'), click: () => act.copy(p.pageURL) },
      ])
  }
  sections.push([{ label: L('검사', 'Inspect'), click: () => act.inspect() }])
  return sections
    .filter((s) => s.length)
    .flatMap((s, i): MenuItemConstructorOptions[] => (i ? [{ type: 'separator' }, ...s] : s))
}

/** Items added by extensions. Separated by a line per extension. */
export function extensionItems(
  menu: ExtensionMenu,
  click: (c: { token: string; extensionId: string; key: string }) => void,
): MenuItemConstructorOptions[] {
  const item = (extensionId: string, i: ExtensionMenuItem): MenuItemConstructorOptions =>
    i.type === 'separator'
      ? { type: 'separator' }
      : {
          label: i.title.replaceAll('&', '&&'),
          enabled: i.enabled,
          ...(i.children.length
            ? { submenu: i.children.map((c) => item(extensionId, c)) }
            : {
                type: i.type,
                checked: i.checked,
                click: () => click({ token: menu.token, extensionId, key: i.key }),
              }),
        }
  return menu.groups.flatMap((g) => [{ type: 'separator' as const }, ...g.items.map((i) => item(g.extensionId, i))])
}
