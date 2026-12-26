// What the extension bundle (original orca code) and the Pitter browser exchange.
import type { ExtensionAct, ExtensionInfo, ExtensionMenu, ExtensionReply } from '@pitter/protocol'
import type { BrowserWindow, DownloadItem, Input, Session, WebContents } from 'electron'

/** Answered by main without using the bundle. */
export type OwnAct = 'list' | 'use' | 'storePage' | 'unpacked'
export type EngineAct = Exclude<ExtensionAct, { do: OwnAct }> | { do: 'folder'; profile: string; path: string }

export type ExtensionProfile = { id: string; label: string; partition: string }
/** Extensions turned on and extensions pinned to the toolbar, per profile. */
export type ExtensionLists = 'enabled' | 'pinned'
/** Tabs of profiles with extensions on. Includes those unloaded from memory. */
export type ExtensionTab = { id: string; profile: string; url: string; title: string }

/** What the bundle borrows from Pitter. */
export interface ExtensionHost {
  /** Folder with the preloads and worker scripts. */
  files: string
  /** Does not bring the window forward or show notifications (hidden test window). */
  quiet: boolean
  ko(): boolean
  /** Home folder with other browsers' data. */
  home: string
  window(): BrowserWindow | undefined
  profiles(): ExtensionProfile[]
  ids(list: ExtensionLists, profile: string): string[]
  change(list: ExtensionLists, next: (all: Record<string, string[]>) => Record<string, string[]>): void
  /** Tabs open now, in the order opened. Tabs of profiles without extensions on are not included. */
  pages(): { id: string; contents: WebContents }[]
  tabs(): ExtensionTab[]
  /** Whether it is a page or side panel inside a Pitter window. Also true for one being created. */
  inside(contents: WebContents): boolean
  /** Whether it is a shortcut Pitter uses. It comes before extension shortcuts. */
  usesKey(input: Input): boolean
  openTab(o: { profile: string; url: string; active: boolean }): string
  closeTab(pageId: string): void
  showTab(pageId: string): void
  /** Name or location of a download requested by an extension. */
  placeDownload(item: DownloadItem, at: { path: string } | { name: string }): void
  /** Side panels open now. The view of any not listed here is destroyed. */
  panels(ids: string[]): void
  /** Lets the page beside the panel take a Pitter shortcut pressed in the side panel. */
  panelKeys(panel: WebContents, page: () => string | null): () => void
}

/** What the bundle exports. */
export interface ExtensionEngine {
  start(): void
  window(w: BrowserWindow): void
  list(profile: string): Promise<ExtensionInfo[]>
  act(a: EngineAct, screen: WebContents): Promise<ExtensionReply>
  /** Whether that browser profile has extensions available from the web store. */
  importable(source: string, from: string): Promise<boolean>
  /** Turns on the profile's extensions and waits until pages may be opened. */
  ready(partition: string): Promise<void>
  /** Tabs that appeared or went away. A tab unloaded from memory has not gone away. */
  opened(partition: string): void
  closed(partition: string, pageId: string): void
  /** The tab got a page. */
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
  /** Makes room for a side panel. What make creates is filled with the extension's page in place. */
  panel(id: string, make: (partition: string) => WebContents): WebContents | undefined
  /** Deletes the extension and its data from the profile. */
  drop(p: ExtensionProfile): Promise<void>
  /** Ids of the extensions in the profile. */
  installed(profile: string): string[]
  /** Saves what is left before quitting. */
  close(): Promise<void>
}
