// orca의 확장 프로그램 코드가 부르는 orca의 다른 부분을 Pitter의 것으로 잇는다.
// 묶을 때(scripts/extensions.mjs) 그 모듈들이 모두 이 파일로 바뀌므로 이름은 orca의 것을 그대로 쓴다.
// 기기로 이어지는 페이지와 에이전트 페이지에서는 확장을 돌리지 않으므로 그쪽 물음에는 늘 없다고 답한다.
import { net, webContents, type BrowserWindow, type DownloadItem, type Session, type WebContents } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ExtensionHost } from './types.js'

let given: ExtensionHost | undefined
export const setHost = (h: ExtensionHost): void => void (given = h)
const host = (): ExtensionHost => {
  if (!given) throw new Error('확장 프로그램이 아직 이어지지 않았다.')
  return given
}
const none = () => {}

/** orca는 webview의 종류와 그것을 품은 화면으로 탭을 알아본다. Pitter의 탭은 WebContentsView라 여기서 답한다. */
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
/** orca의 워크트리 자리. Pitter의 브라우저 탭은 워크트리에 묶이지 않는다. */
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
  // Pitter에서는 탭 하나가 페이지 하나다.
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
  /** 가려진 페이지는 그리지 않으므로, 찍는 동안 늦추지 않게 한다. */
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
/** orca의 세션 목록은 원본에서 확장 코드를 도로 부른다. 돌고 도는 의존을 여기서 끊는다. */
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

// ── 탭 ──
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
    // orca의 빈 새 탭 주소다.
    url: url === 'data:text/html,' ? 'about:blank' : url,
    active: activate !== false,
  }),
})
export const closeBrowserTabInRenderer = async (_window: number, pageId: string) => host().closeTab(pageId)
export const activateBrowserTabInRenderer = async (_window: number, pageId: string) => host().showTab(pageId)
/** Pitter의 탭은 만들 때 바로 페이지가 생긴다. */
export const waitForTabRegistration = async (_pageId: string) => {}

// ── 창 ──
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
/** 옆 칸의 목록만 이 길로 나간다. 화면에 알리는 것과 함께 없어진 칸을 치운다. */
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

// ── 입력 ──
export const isAgentInjectingInput = () => false
export const KEYBINDING_DEFINITIONS = [{ id: 'pitter' }]
export const isFloatingWorkspaceKeybindingActionId = () => false
export const keybindingMatchesAction = (_id: string, input: Electron.Input) => host().usesKey(input)
export const forwardGuestMousePress = () => false
export const setupGuestShortcutForwarding = (o: { browserTabId: () => string | null; guest: WebContents }) =>
  host().panelKeys(o.guest, o.browserTabId)

// ── 다른 기기로 이어지는 페이지: 확장을 돌리지 않는다 ──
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

// ── 그 밖 ──
const KO: Record<string, string> = {
  importCanceled: '가져오기를 그만두었어요',
  installCanceled: '추가하지 않았어요',
  onlyChromeWebStore: '크롬 웹 스토어에서 받은 것만 가져올 수 있어요',
  manifestV2Unsupported: '지원이 끝난 옛 형식(Manifest V2)이에요',
  couldNotReadList: '{{browser}}의 확장 프로그램 목록을 읽지 못했어요.',
  importFailed: '{{browser}}의 확장 프로그램을 가져오지 못했어요.',
}
/** 묶음에서 화면에 보일 글을 만드는 곳은 가져오기뿐이다. */
export const translateMain = (key: string, en: string, values: Record<string, string> = {}) =>
  ((host().ko() && KO[key.split('.').at(-1)!]) || en).replace(
    /\{\{(\w+)\}\}/g,
    (_all, name: string) => values[name] ?? '',
  )
export class CookieClearInProgress extends Error {
  cleared = Promise.resolve()
}
/** Pitter의 요청 처리기는 처음부터 끝까지 듣는다. */
export const holdBrowserSessionRequestGate = () => none
export const mainSessionFetch = (input: string | URL, init?: RequestInit) =>
  net.fetch(String(input), { ...init, credentials: 'omit', cache: 'no-store' })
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
/** Pitter는 프록시의 비밀번호를 받지 않는다. 물으면 요청을 접는다. */
export const answerProxyLoginOnce = (request: Electron.ClientRequest) =>
  void request.on('login', (_auth, answer) => answer())
export const grantDirAcl = none
/** 서버가 든 앱은 맥뿐이라 Windows 레지스트리는 읽지 않는다. */
export const loadWindowsNativeRegistry = () => null
export const WINDOWS_REG_SZ = 1
export const WINDOWS_REG_EXPAND_SZ = 2
export const getForkedChildEntryPath = (name: string) => {
  throw new Error(`Windows에서만 쓰는 파일이다: ${name}`)
}
