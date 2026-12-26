// Entry of the extension bundle. It imports the orca clone directly, so it is excluded from type checking (bundled by scripts/extensions.mjs).
import { notifyBrowserExtensionActionsChanged } from 'orca/main/browser/extensions/actions/browser-extension-action-registry'
import {
  activateBrowserExtensionAction,
  emitBrowserExtensionActionEvent,
  getBrowserExtensionToolbarState,
} from 'orca/main/browser/extensions/actions/browser-extension-toolbar'
import { setBrowserExtensionPinned } from 'orca/main/browser/extensions/actions/browser-extension-toolbar-pins'
import {
  addUnpackedBrowserExtension,
  listBrowserExtensionsForProfile,
  openBrowserExtensionOptions,
  reloadUnpackedBrowserExtension,
  removeBrowserExtension,
  reviewBrowserExtensionUpdate,
  setBrowserExtensionEnabled,
} from 'orca/main/browser/extensions/browser-extension-management'
import { initializeBrowserExtensionSupport } from 'orca/main/browser/extensions/browser-extension-startup'
import {
  buildBrowserExtensionActionContextMenu,
  buildBrowserExtensionPageContextMenu,
  runBrowserExtensionContextMenuClick,
} from 'orca/main/browser/extensions/context-menus/browser-extension-context-menu-host'
import { respondToBrowserExtensionInstallPrompt } from 'orca/main/browser/extensions/permissions/browser-extension-install-prompt'
import { trackAttachedBrowserExtensionSessionIdle } from 'orca/main/browser/extensions/profile-sessions/browser-extension-idle-tracking'
import { whenBrowserPartitionReadyForPage } from 'orca/main/browser/extensions/profile-sessions/browser-extension-page-readiness'
import {
  attachBrowserExtensionsToProfileSession,
  detachBrowserExtensionsFromProfileSession,
  getBrowserExtensionSessionForProfile,
} from 'orca/main/browser/extensions/profile-sessions/browser-extension-session-loader'
import {
  admitBrowserExtensionSidePanelAttach,
  prepareBrowserExtensionSidePanelAttach,
  startBrowserExtensionSidePanelGuest,
} from 'orca/main/browser/extensions/side-panel/browser-extension-side-panel-attach'
import { associateBrowserExtensionSidePanelGuest } from 'orca/main/browser/extensions/side-panel/browser-extension-side-panel-guests'
import {
  closeBrowserExtensionSidePanelById,
  getBrowserExtensionSidePanelRecord,
  listBrowserExtensionSidePanels,
  noteBrowserExtensionSidePanelShown,
} from 'orca/main/browser/extensions/side-panel/browser-extension-side-panel-host'
import { noteBrowserPageGuestEvicted } from 'orca/main/browser/extensions/tabs-and-windows/browser-extension-discarded-tabs'
import { announceRegisteredBrowserExtensionTab } from 'orca/main/browser/extensions/tabs-and-windows/browser-extension-tab-lifecycle'
import { recordActiveBrowserPage } from 'orca/main/browser/extensions/tabs-and-windows/browser-extension-tab-model'
import { trackBrowserExtensionMainWindow } from 'orca/main/browser/extensions/tabs-and-windows/browser-extension-window-model'
import {
  classifyChromiumProfileExtensions,
  readExtensionSettingsMap,
} from 'orca/main/browser/import/browser-extensions-discovery'
import { importBrowserExtensionsFromProfile } from 'orca/main/browser/import/browser-extensions-import'
import {
  CHROMIUM_BROWSERS,
  isSafeBrowserProfileDirectory,
} from 'orca/main/browser/cookies/sources/browser-cookie-source-profiles'
import { installBrowserExtensionFromWebStore } from 'orca/main/browser/extensions/web-store/browser-extension-webstore-service'
import {
  noteBrowserPageClosed,
  noteBrowserPageOpened,
} from 'orca/main/browser/guest-lifecycle/browser-page-partition-presence'
import { closeBrowserExtensionProfileDocumentStores } from 'orca/main/browser/extensions/profile-storage/browser-extension-profile-document-store'
import { closeBrowserExtensionProfileStateStore } from 'orca/main/browser/extensions/profile-storage/browser-extension-profile-state-store'
import {
  answerBrowserSessionBeforeRequest,
  decideBrowserSessionRequestHeaders,
} from 'orca/main/browser/sessions/requests/browser-session-request-decisions'
import { reportBrowserSessionWebRequest } from 'orca/main/browser/sessions/requests/browser-session-web-request-observer'
import { join } from 'node:path'
import { browserManager, setHost, setLoader } from './orca-shims.js'
import type { EngineAct, ExtensionEngine, ExtensionHost } from './types.js'

const FAILS = {
  'support-disabled': 'off',
  'invalid-web-store-input': 'bad_input',
  'profile-unavailable': 'no_profile',
  'already-added': 'already',
} as const
type OrcaResult = { ok: true } | { ok: false; error: string; failure?: { reason: keyof typeof FAILS } }
const failed = (r: { error: string; failure?: { reason: keyof typeof FAILS } }) => ({
  ok: false as const,
  why: r.failure ? FAILS[r.failure.reason] : ('other' as const),
  error: r.error,
})
const did = (ok: boolean) => (ok ? { ok: true as const } : { ok: false as const, why: 'other' as const })
const result = (r: OrcaResult) => (r.ok ? { ok: true as const } : failed(r))

/** Pitter's tab list made to look like orca's saved window state. Extensions read sleeping tabs from here. */
const savedTabs = (host: ExtensionHost) => {
  const heard = new Set<(hostId: null) => void>()
  return {
    told: () => heard.forEach((f) => f(null)),
    source: {
      getWorkspaceSessionHostIds: () => ['local'],
      getWorkspaceSession: () => {
        const tabs = host.tabs()
        return {
          browserTabsByWorktree: { pitter: tabs.map((t) => ({ id: t.id, sessionProfileId: t.profile })) },
          browserPagesByWorkspace: Object.fromEntries(
            tabs.map((t) => [t.id, [{ id: t.id, url: t.url, title: t.title }]]),
          ),
        }
      },
      onWorkspaceSessionWritten: (f: (hostId: null) => void) => {
        heard.add(f)
        return () => heard.delete(f)
      },
    },
  }
}

/** The browser names found by the server equal orca's family. */
const importFrom = (host: ExtensionHost, source: string, from: string) => {
  const def = CHROMIUM_BROWSERS.find((b: { family: string }) => b.family === source)
  if (!def || !isSafeBrowserProfileDirectory(from)) return undefined
  const rootPath = join(host.home, 'Library', 'Application Support', def.macRoot)
  return { family: def.family, label: def.label, rootPath, selectedProfile: from, cookiesPath: '', profiles: [] }
}

type Doing<K extends EngineAct['do']> = Extract<EngineAct, { do: K }>

async function fromStore(a: Doing<'store'>, screen: Electron.WebContents) {
  const r = await installBrowserExtensionFromWebStore(a.profile, a.input, screen)
  if (r.status === 'installed') return { ok: true as const, name: r.name }
  return r.status === 'cancelled' ? { ok: false as const, why: 'cancelled' as const } : failed(r)
}

async function fromBrowser(host: ExtensionHost, a: Doing<'import'>, screen: Electron.WebContents) {
  const from = importFrom(host, a.source, a.from)
  if (!from) return { ok: false as const, why: 'other' as const }
  const r = await importBrowserExtensionsFromProfile(from, a.profile, { renderer: screen })
  // If there are individual reasons, show those.
  if (r.status === 'error' && !r.skippedItems.length)
    return { ok: false as const, why: 'other' as const, error: r.error }
  return {
    ok: true as const,
    installed: r.installedNames,
    already: r.alreadyInstalledCount,
    skipped: r.skippedItems,
  }
}

function pin(a: Doing<'pin'>) {
  setBrowserExtensionPinned(a.profile, a.id, a.on)
  notifyBrowserExtensionActionsChanged(a.profile)
  const ses = getBrowserExtensionSessionForProfile(a.profile)
  if (ses) emitBrowserExtensionActionEvent(ses, a.id, 'onUserSettingsChanged', [{ isOnToolbar: a.on }])
  return { ok: true as const }
}

export function createEngine(host: ExtensionHost): ExtensionEngine {
  setHost(host)
  setLoader({
    attach: attachBrowserExtensionsToProfileSession as never,
    sessionFor: getBrowserExtensionSessionForProfile,
    trackIdle: trackAttachedBrowserExtensionSessionIdle,
  })
  const saved = savedTabs(host)

  const act = async (a: EngineAct, screen: Electron.WebContents) => {
    switch (a.do) {
      case 'store':
        return fromStore(a, screen)
      case 'import':
        return fromBrowser(host, a, screen)
      case 'folder':
        return result(await addUnpackedBrowserExtension(a.profile, a.path))
      case 'enable':
        return result(await setBrowserExtensionEnabled(a.profile, a.id, a.on))
      case 'remove':
        return result(await removeBrowserExtension(a.id))
      case 'reload':
        return result(await reloadUnpackedBrowserExtension(a.id))
      case 'review':
        return result(await reviewBrowserExtensionUpdate(a.id, screen))
      case 'options':
        return result(await openBrowserExtensionOptions(a.profile, a.id))
      case 'bar':
        return getBrowserExtensionToolbarState(a.page)
      case 'pin':
        return pin(a)
      case 'press':
        return result(
          activateBrowserExtensionAction({
            browserPageId: a.page,
            extensionId: a.id,
            anchor: a.anchor,
            popupOnly: a.popupOnly === true,
          }),
        )
      case 'menu':
        return buildBrowserExtensionActionContextMenu(
          a.profile,
          a.id,
          a.page ? browserManager.getGuestWebContentsId(a.page) : null,
        )
      case 'menuClick':
        return did(runBrowserExtensionContextMenuClick({ token: a.token, extensionId: a.id, key: a.key }))
      case 'panels':
        return listBrowserExtensionSidePanels()
      case 'panelShown':
        noteBrowserExtensionSidePanelShown(a.panel, a.page)
        return { ok: true as const }
      case 'panelClose':
        closeBrowserExtensionSidePanelById(a.panel)
        return { ok: true as const }
      case 'answer':
        return did(respondToBrowserExtensionInstallPrompt(screen, { requestId: a.requestId, accepted: a.ok }))
    }
  }

  return {
    start: () => initializeBrowserExtensionSupport({ enabled: true, savedBrowserTabs: saved.source as never }),
    window: trackBrowserExtensionMainWindow,
    list: async (profile) => (await listBrowserExtensionsForProfile(profile)).extensions,
    act: act as ExtensionEngine['act'],
    importable: async (source, from) => {
      const b = importFrom(host, source, from)
      const dir = b && join(b.rootPath, from)
      const found = dir && (await readExtensionSettingsMap(dir))
      if (!found) return false
      return (await classifyChromiumProfileExtensions(found, dir)).some(
        (x: { kind: string }) => x.kind === 'installable',
      )
    },
    ready: (partition) => whenBrowserPartitionReadyForPage(partition),
    opened: noteBrowserPageOpened,
    closed: (partition, pageId) => {
      noteBrowserPageClosed(partition)
      for (const p of listBrowserExtensionSidePanels())
        if (p.workspaceId === pageId || p.browserPageId === pageId) closeBrowserExtensionSidePanelById(p.id)
    },
    attached: (pageId, contents) => announceRegisteredBrowserExtensionTab(pageId, contents.id),
    napped: (pageId) => {
      noteBrowserPageGuestEvicted(pageId)
      saved.told()
    },
    tabsChanged: saved.told,
    active: recordActiveBrowserPage,
    request: (ses, d, done) => {
      reportBrowserSessionWebRequest(ses, 'onBeforeRequest', d)
      answerBrowserSessionBeforeRequest(ses, d, done)
    },
    headers: (ses, d, headers) => {
      reportBrowserSessionWebRequest(ses, 'onBeforeSendHeaders', d)
      return decideBrowserSessionRequestHeaders(ses, d, headers)
    },
    pageMenu: buildBrowserExtensionPageContextMenu,
    menuClick: runBrowserExtensionContextMenuClick,
    panel: (id, make) => {
      const marker = prepareBrowserExtensionSidePanelAttach(id)
      const partition = getBrowserExtensionSidePanelRecord(id)?.partition
      const screen = host.window()?.webContents
      if (!marker || !partition || !screen) return undefined
      if (!admitBrowserExtensionSidePanelAttach(marker, screen.id, partition)) return undefined
      const made = make(partition)
      associateBrowserExtensionSidePanelGuest(made)
      startBrowserExtensionSidePanelGuest(made)
      return made
    },
    drop: (p) => detachBrowserExtensionsFromProfileSession(p as never),
    installed: (profile) =>
      getBrowserExtensionSessionForProfile(profile)
        ?.extensions.getAllExtensions()
        .map((e: Electron.Extension) => e.id) ?? [],
    close: async () =>
      void (await Promise.all([
        closeBrowserExtensionProfileDocumentStores(),
        closeBrowserExtensionProfileStateStore(),
      ])),
  }
}
