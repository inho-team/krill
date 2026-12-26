// Connects the other parts of orca that its extension code calls to Pitter's own.
// When bundling (scripts/extensions.mjs), all those modules are replaced by this file, so the names are kept exactly as in orca.
// Extensions do not run on pages connected to a device or on agent pages, so questions about those are always answered with none.
import { net, webContents, type BrowserWindow, type DownloadItem, type Session, type WebContents } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ExtensionHost } from './types.js'

let given: ExtensionHost | undefined
export const setHost = (h: ExtensionHost): void => void (given = h)
const host = (): ExtensionHost => {
  if (!given) throw new Error('Extensions are not connected yet.')
  return given
}
const none = () => {}

/** orca recognizes a tab by the webview type and the screen holding it. Pitter's tabs are WebContentsViews, so they are answered here. */
export const kindOf = (c: WebContents) => (host().inside(c) ? 'webview' : c.getType())
export const hostOf = (c: WebContents) => (host().inside(c) ? host().window()?.webContents : undefined)

const pageOf = (id: number) =>
  host()
    .pages()
    .find((p) => p.contents.id === id)
const pageBy = (pageId: string) =>
  host()
    .pages()
    .find((p) => p.id === pageId)
/** orca's worktree slot. Pitter's browser tabs are not tied to a worktree. */
const PLACE = 'pitter'

type DownloadOwner = (webContentsId: number) => string | null
let downloadOwner: DownloadOwner = () => null
export const downloadOwnerOf = (id: number) => downloadOwner(id)

export const browserManager = {
  getTabIdForWebContentsId: (id: number) => pageOf(id)?.id ?? null,
  getOwningTabIdForGuestWebContentsId: (id: number) => pageOf(id)?.id ?? null,
  getGuestWebContentsId: (pageId: string) => pageBy(pageId)?.contents.id ?? null,
  getWebContentsIdByTabId: () =>
    new Map(
      host()
        .pages()
        .map((p) => [p.id, p.contents.id]),
    ),
  getWorktreeIdForTab: (pageId: string) => (pageBy(pageId) ? PLACE : undefined),
  // In Pitter, one tab is one page.
  getWorkspaceIdForPage: (pageId: string) =>
    host()
      .tabs()
      .some((t) => t.id === pageId)
      ? pageId
      : null,
  getPageIdsOfTab: (tabId: string) =>
    host()
      .tabs()
      .some((t) => t.id === tabId)
      ? [tabId]
      : [],
  getRendererContextForGuest: (id: number) => {
    const page = pageOf(id)
    const renderer = host().window()?.webContents
    return page && renderer ? { browserPageId: page.id, renderer } : null
  },
  getKeybindingOverrides: () => undefined,
  getFloatingWorkspaceShortcutsActive: () => true,
  isAgentLeadingGuest: () => false,
  findAgentPageInSession: () => null,
  /** Hidden pages are not painted, so avoid throttling while capturing. */
  holdPaintForCapture: (id: number) => {
    const c = webContents.fromId(id)
    const before = c?.getBackgroundThrottling() ?? true
    c?.setBackgroundThrottling(false)
    return () => void (c && !c.isDestroyed() && c.setBackgroundThrottling(before))
  },
  setUnownedDownloadOwnerResolver: (f: DownloadOwner) => void (downloadOwner = f),
  markExtensionDownload: none,
  requestDownloadSavePath: (item: DownloadItem, path: string) => host().placeDownload(item, { path }),
  requestDownloadFilename: (item: DownloadItem, name: string) => host().placeDownload(item, { name }),
}

type Profile = { id: string; scope: 'isolated'; partition: string; label: string; source: null }
type Lists = Record<string, string[]>
const profileOf = (p: { id: string; label: string; partition: string } | undefined): Profile | null =>
  p ? { id: p.id, scope: 'isolated', partition: p.partition, label: p.label, source: null } : null
const byPartition = (partition: string) =>
  host()
    .profiles()
    .find((p) => p.partition === partition)
let attach: (profile: Profile, enabled: string[]) => Session | null = () => null
let sessionFor: (profileId: string) => Session | null = () => null
let trackIdle: (profileId: string, ses: Session, again: () => Promise<boolean>) => void = none
/** In the original, orca's session list calls back into the extension code. The circular dependency is cut here. */
export const setLoader = (l: { attach: typeof attach; sessionFor: typeof sessionFor; trackIdle: typeof trackIdle }) => {
  attach = l.attach
  sessionFor = l.sessionFor
  trackIdle = l.trackIdle
}
export const browserSessionRegistry = {
  listProfiles: () =>
    host()
      .profiles()
      .map((p) => profileOf(p)!),
  getProfile: (id: string) =>
    profileOf(
      host()
        .profiles()
        .find((p) => p.id === id),
    ),
  resolveKnownPartition: (id: string | null | undefined) =>
    host()
      .profiles()
      .find((p) => p.id === id)?.partition ?? null,
  profileIdForPartition: (partition: string) => byPartition(partition)?.id ?? null,
  profileIdForSession: (ses: Session) =>
    host()
      .profiles()
      .find((p) => sessionFor(p.id) === ses)?.id ?? null,
  ensureSessionInitialized: async (_partition: string) => {},
  attachExtensions: async (id: string): Promise<boolean> => {
    const profile = browserSessionRegistry.getProfile(id)
    if (!profile) return false
    if (sessionFor(id)) return true
    const ses = attach(profile, host().ids('enabled', id))
    if (ses) trackIdle(id, ses, () => browserSessionRegistry.attachExtensions(id))
    return !!ses
  },
  getEnabledExtensionIds: (id: string) => host().ids('enabled', id),
  updateEnabledExtensionIds: (next: (all: Lists) => Lists) => host().change('enabled', next),
  getPinnedExtensionIds: (id: string) => host().ids('pinned', id),
  updatePinnedExtensionIds: (next: (all: Lists) => Lists) => host().change('pinned', next),
}

// ── Tabs ──
export const whenBrowserMainWindowReady = async (): Promise<BrowserWindow | null> => host().window() ?? null
export const createBrowserTabInRenderer = async (
  _host: unknown,
  url: string,
  _worktree: string | undefined,
  profile: string | undefined,
  _partition: string | undefined,
  activate?: boolean,
) => ({
  browserPageId: host().openTab({
    profile: profile ?? '',
    // This is orca's address for an empty new tab.
    url: url === 'data:text/html,' ? 'about:blank' : url,
    active: activate !== false,
  }),
})
export const closeBrowserTabInRenderer = async (_window: number, pageId: string) => host().closeTab(pageId)
export const activateBrowserTabInRenderer = async (_window: number, pageId: string) => host().showTab(pageId)
/** Pitter's tabs get a page as soon as they are created. */
export const waitForTabRegistration = async (_pageId: string) => {}

// ── Windows ──
export const MAIN_WINDOW_KEY = 'main'
export const mainProcessState = { core: {} as { runtime?: undefined } }
export const hasNonMainWorkspaceOwner = () => false
export const workspaceIdentityFor = () => null
export const ownerOfWorkspaceBrowserPage = () => MAIN_WINDOW_KEY
const mainWindows = () => {
  const window = host().window()
  return window && !window.isDestroyed() ? [{ window, windowKey: MAIN_WINDOW_KEY }] : []
}
export const appWindowByKey = () => mainWindows()[0]
/** Only the side panel list goes out this way. Clears panels that are gone while informing the screen. */
export const fullAppWindows = () =>
  mainWindows().map(({ window, windowKey }) => ({
    windowKey,
    window: {
      isDestroyed: () => window.isDestroyed(),
      webContents: {
        isDestroyed: () => window.webContents.isDestroyed(),
        send: (channel: string, panels: { id: string }[]) => {
          host().panels(panels.map((p) => p.id))
          window.webContents.send(channel, panels)
        },
      },
    },
  }))
export const sendToAllFullWindowsOrFallback = (w: BrowserWindow | null, channel: string, payload: unknown) => {
  if (w && !w.isDestroyed()) w.webContents.send(channel, payload)
}
export const isBackgroundLaunch = () => host().quiet
export const showWindowWithoutStealingFocus = (w: BrowserWindow) => {
  if (!w.isDestroyed() && !host().quiet) w.showInactive()
}
export const showWhenAppActive = showWindowWithoutStealingFocus

// ── Input ──
export const isAgentInjectingInput = () => false
export const KEYBINDING_DEFINITIONS = [{ id: 'pitter' }]
export const isFloatingWorkspaceKeybindingActionId = () => false
export const keybindingMatchesAction = (_id: string, input: Electron.Input) => host().usesKey(input)
export const forwardGuestMousePress = () => false
export const setupGuestShortcutForwarding = (o: { browserTabId: () => string | null; guest: WebContents }) =>
  host().panelKeys(o.guest, o.browserTabId)

// ── Pages connected to other devices: extensions do not run ──
export const isBrowserClientPageGuest = () => false
export const enforceBrowserRouteWebRtcPolicy = none
export const isLocalSshBrowserPartition = () => false
export const localSshBrowserPartitionForSession = () => null
export const isBrowserRoutePartition = () => false
export const browserRouteSessionRegistry = { isAllowedPartition: () => false, getPartitionForSession: () => null }
export const routedLocalBrowserProfileId = () => null

export const LOCAL_EXECUTION_HOST_ID = 'local'
export const normalizeExecutionHostId = () => LOCAL_EXECUTION_HOST_ID
export const getCurrentLocalPlatform = () => process.platform

// ── Others ──
const KO: Record<string, string> = {
  importCanceled: '가져오기를 그만두었어요',
  installCanceled: '추가하지 않았어요',
  onlyChromeWebStore: '크롬 웹 스토어에서 받은 것만 가져올 수 있어요',
  manifestV2Unsupported: '지원이 끝난 옛 형식(Manifest V2)이에요',
  couldNotReadList: '{{browser}}의 확장 프로그램 목록을 읽지 못했어요.',
  importFailed: '{{browser}}의 확장 프로그램을 가져오지 못했어요.',
}
/** Import is the only place in the bundle that builds text shown on screen. */
export const translateMain = (key: string, en: string, values: Record<string, string> = {}) =>
  ((host().ko() && KO[key.split('.').at(-1)!]) || en).replace(
    /\{\{(\w+)\}\}/g,
    (_all, name: string) => values[name] ?? '',
  )
export class CookieClearInProgress extends Error {
  cleared = Promise.resolve()
}
/** Pitter's request handler listens from start to end. */
export const holdBrowserSessionRequestGate = () => none
export const mainSessionFetch = (input: string | URL, init?: RequestInit) => {
  const timeout = AbortSignal.timeout(5 * 60_000)
  return net.fetch(String(input), {
    ...init,
    signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
    credentials: 'omit',
    cache: 'no-store',
  })
}
export const findBundledMainFile = (name: string) => {
  const path = join(host().files, name)
  return existsSync(path) ? path : undefined
}
export const showDesktopNotification = (n: Electron.Notification) => void (host().quiet || n.show())
export const closeDesktopNotification = (n: Electron.Notification) => n.close()
export const recordBrowserExtensionInstalled = none
export const recordBrowserExtensionUsed = none
export const enterSyncCall = none
export const exitSyncCall = none
/** Pitter does not accept a proxy password. If asked, it drops the request. */
export const answerProxyLoginOnce = (request: Electron.ClientRequest) =>
  void request.on('login', (_auth, answer) => answer())
export const grantDirAcl = none
/** The app with the server is Mac only, so the Windows registry is not read. */
export const loadWindowsNativeRegistry = () => null
export const WINDOWS_REG_SZ = 1
export const WINDOWS_REG_EXPAND_SZ = 2
export const getForkedChildEntryPath = (name: string) => {
  throw new Error(`This file is used only on Windows: ${name}`)
}
