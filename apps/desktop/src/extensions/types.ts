// 확장 프로그램 묶음(orca 원본)과 Pitter 브라우저가 주고받는 것.
import type { ExtensionAct, ExtensionInfo, ExtensionMenu, ExtensionReply } from '@pitter/protocol'
import type { BrowserWindow, DownloadItem, Input, Session, WebContents } from 'electron'

/** 묶음을 쓰지 않고 main이 답하는 것. */
export type OwnAct = 'list' | 'use' | 'storePage' | 'unpacked'
export type EngineAct = Exclude<ExtensionAct, { do: OwnAct }> | { do: 'folder'; profile: string; path: string }

export type ExtensionProfile = { id: string; label: string; partition: string }
/** 프로필마다 켠 확장과 도구 막대에 고정한 확장. */
export type ExtensionLists = 'enabled' | 'pinned'
/** 확장을 켠 프로필의 탭. 메모리에서 내린 것도 들어 있다. */
export type ExtensionTab = { id: string; profile: string; url: string; title: string }

/** 묶음이 Pitter에서 빌려 쓰는 것. */
export interface ExtensionHost {
  /** 프리로드와 워커 스크립트가 있는 폴더. */
  files: string
  /** 창을 앞으로 가져오지 않고 알림도 띄우지 않는다(숨긴 시험 창). */
  quiet: boolean
  ko(): boolean
  /** 다른 브라우저의 자료가 있는 홈 폴더. */
  home: string
  window(): BrowserWindow | undefined
  profiles(): ExtensionProfile[]
  ids(list: ExtensionLists, profile: string): string[]
  change(list: ExtensionLists, next: (all: Record<string, string[]>) => Record<string, string[]>): void
  /** 지금 떠 있는 탭, 연 차례대로. 확장을 켜지 않은 프로필의 탭은 없다. */
  pages(): { id: string; contents: WebContents }[]
  tabs(): ExtensionTab[]
  /** Pitter 창 안에 든 페이지나 옆 칸인지. 만드는 중인 것도 그렇다고 답한다. */
  inside(contents: WebContents): boolean
  /** Pitter가 쓰는 단축키인지. 확장의 단축키보다 앞선다. */
  usesKey(input: Input): boolean
  openTab(o: { profile: string; url: string; active: boolean }): string
  closeTab(pageId: string): void
  showTab(pageId: string): void
  /** 확장이 시킨 다운로드의 이름이나 자리. */
  placeDownload(item: DownloadItem, at: { path: string } | { name: string }): void
  /** 지금 열린 옆 칸. 여기에 없는 것의 화면은 없앤다. */
  panels(ids: string[]): void
  /** 옆 칸에서 누른 Pitter 단축키를 그 옆 페이지가 받게 한다. */
  panelKeys(panel: WebContents, page: () => string | null): () => void
}

/** 묶음이 내놓는 것. */
export interface ExtensionEngine {
  start(): void
  window(w: BrowserWindow): void
  list(profile: string): Promise<ExtensionInfo[]>
  act(a: EngineAct, screen: WebContents): Promise<ExtensionReply>
  /** 그 브라우저의 프로필에 웹 스토어에서 받을 수 있는 확장이 있는지. */
  importable(source: string, from: string): Promise<boolean>
  /** 프로필의 확장을 켜고, 페이지를 열어도 될 때까지 기다린다. */
  ready(partition: string): Promise<void>
  /** 탭이 생기고 없어진 것. 메모리에서 내린 탭은 없어진 것이 아니다. */
  opened(partition: string): void
  closed(partition: string, pageId: string): void
  /** 탭에 페이지가 생겼다. */
  attached(pageId: string, contents: WebContents): void
  napped(pageId: string): void
  tabsChanged(): void
  active(pageId: string): void
  request(ses: Session, d: Electron.OnBeforeRequestListenerDetails, done: (r: Electron.CallbackResponse) => void): void
  headers(
    ses: Session,
    d: Electron.OnBeforeSendHeadersListenerDetails,
    headers: Record<string, string>,
  ): Record<string, string>
  pageMenu(contents: WebContents, params: Electron.ContextMenuParams): ExtensionMenu | null
  menuClick(c: { token: string; extensionId: string; key: string }): boolean
  /** 옆 칸의 자리를 만든다. make가 만든 것을 그 자리에서 확장의 페이지로 채운다. */
  panel(id: string, make: (partition: string) => WebContents): WebContents | undefined
  /** 프로필에서 확장과 그 자료를 지운다. */
  drop(p: ExtensionProfile): Promise<void>
  /** 프로필에 있는 확장의 id. */
  installed(profile: string): string[]
  /** 끄기 전에 남은 것을 저장한다. */
  close(): Promise<void>
}
