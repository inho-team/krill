import * as z from 'zod'
import { FilePath } from './files.js'
import type { PasswordMerge } from './passwords.js'

/** One of my browser tabs. The id is built from the space and a number, like `me-p1`, and numbers are not reused. */
export type BrowserPage = {
  id: string
  url: string
  title: string
  loading: boolean
  /** How many times it reloaded after opening. Shows that the page was drawn again even if a brief loading flash was missed. */
  loads?: number
  canGoBack: boolean
  canGoForward?: boolean
  /** Zoom level (%). Absent at 100. Remembered per site. */
  zoom?: number
  /** The emulated screen size (an id in BROWSER_VIEWS). */
  view?: BrowserViewId
  /** Color scheme reported to the site. If absent, it follows this computer's setting. */
  scheme?: 'light' | 'dark'
  /** Shrinks a wide page to the width of the pane. Remembered per site. */
  fit?: true
  /** Address of the site icon. The server fetches the image. */
  icon?: string
  /** Playing sound. */
  audible?: true
  /** The user muted it. */
  muted?: true
  /** Developer tools are open, docked inside the pane. */
  devtools?: true
  /** A dialog the page is waiting on for an answer. */
  prompt?: PageAsk
  /** The page is waiting for a passkey or a security key. from is the origin that asked. */
  passkey?: { id: string; from: string }
  /** Address of a new window that was blocked because the user did not click for it. */
  blocked?: string
  /** A tab not opened yet after the app restarted, or unloaded from memory because it was not viewed for long. It opens when viewed. */
  sleeping?: true
  /** Why it could not open or stopped. */
  error?: { code: number; text: string }
  /** It is a development server on this computer, so its certificate can be trusted to open it. */
  trustable?: true
  /** The profile that keeps cookies and logins separate. The default profile if absent. */
  profile?: string
  /** Opens localhost on this device instead of this computer. Cookies are kept separate too. */
  via?: string
  /** The page that opened this one as a new window. */
  openerId?: string
  /** A new window opened in the background (⌘click). */
  background?: true
  /** The site to save a login for. Only on pages in an agent space that the user is controlling. */
  site?: string
  /** Lent to the phone, so it is not shown in this computer's window. */
  remote?: true
  /** A tab that previews a worktree file instead of a web address. */
  doc?: BrowserDoc
}

/** The start of preview addresses. A random name that differs per tab and the file path follow it. */
export const DOC_SCHEME = 'pitter-preview'
/** path is relative to the worktree and changes when a link in the document is followed. */
export type BrowserDoc = { hostId: string; worktreeId: string; path: string; problem?: DocProblem }
/**
 * Why the document or a file it uses could not be read. denied means it is outside the document's folder and the user has to allow it.
 * unreachable: the device could not be reached.
 */
export type DocProblem = {
  why: 'denied' | 'too_large' | 'missing' | 'changed' | 'update' | 'unreachable'
  path: string
}
/** The address to show to people. For preview tabs it is the file path. */
export const addressOf = (page: Pick<BrowserPage, 'url' | 'doc'>) => page.doc?.path ?? page.url
/** Names that point to the computer that opened it (hostname of the URL). */
export const isLoopbackHost = (hostname: string) => /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/i.test(hostname)
/** The error number when the device could not be reached (ERR_PROXY_CONNECTION_FAILED). */
export const DEVICE_UNREACHABLE = -130
/** Files that can be viewed in the browser. */
export const canPreview = (path: string) =>
  /\.(html?|pdf|svg|png|jpe?g|gif|webp|avif|bmp|ico|mp4|webm|mov|mp3|wav|m4a|ogg)$/i.test(path)
export const BrowserDocOpen = z
  .object({ hostId: z.string().min(1).max(200), worktreeId: z.string().min(1).max(4096), path: FilePath })
  .strict()
export type BrowserDocOpen = z.infer<typeof BrowserDocOpen>

/** A dialog or login request raised by the page. from is the origin that asked. */
export type PageAsk = { id: string; from: string } & (
  | { kind: 'alert' | 'confirm'; text: string }
  | { kind: 'prompt'; text: string; value: string }
  /** retry: the previous entry was wrong. */
  | { kind: 'auth'; retry?: true }
  /** what holds names from BROWSER_PERMISSIONS. */
  | { kind: 'permission'; what: string[] }
  /** A web link clicked in a previewed document. The document could send what it read inside the address, so the address is shown and confirmed. */
  | { kind: 'link'; url: string }
  /** A link that opens another app. app is that app's name, absent if this computer does not know it. */
  | { kind: 'app'; scheme: string; app?: string }
  /** The security key holds several accounts for this site. text in the answer is the index of the chosen one (from 0). */
  | { kind: 'account'; site: string; accounts: { name: string; detail?: string }[] }
)

/** Screen size emulation. Sizes and scales match orca (Chrome developer tools). */
export const BROWSER_VIEWS = [
  { id: 'mobile-s', width: 320, height: 568, scale: 2, mobile: true },
  { id: 'mobile-m', width: 375, height: 667, scale: 2, mobile: true },
  { id: 'mobile-l', width: 425, height: 812, scale: 2, mobile: true },
  { id: 'tablet', width: 768, height: 1024, scale: 2, mobile: true },
  { id: 'laptop', width: 1024, height: 768, scale: 1, mobile: false },
  { id: 'laptop-l', width: 1440, height: 900, scale: 1, mobile: false },
  { id: 'desktop', width: 1920, height: 1080, scale: 1, mobile: false },
] as const
export type BrowserViewId = (typeof BROWSER_VIEWS)[number]['id']

export const BROWSER_SEARCHES = ['google', 'duckduckgo', 'bing', 'kagi'] as const
export type BrowserSearch = (typeof BROWSER_SEARCHES)[number]
export const BROWSER_SEARCH_NAMES: Record<BrowserSearch, string> = {
  google: 'Google',
  duckduckgo: 'DuckDuckGo',
  bing: 'Bing',
  kagi: 'Kagi',
}

/** What to tell the page to do. Navigating and closing are separate. */
export const BrowserAct = z.discriminatedUnion('do', [
  z.object({ do: z.literal('forward') }).strict(),
  z.object({ do: z.literal('stop') }).strict(),
  z.object({ do: z.literal('hardReload') }).strict(),
  z.object({ do: z.literal('zoom'), to: z.enum(['in', 'out', 'reset']) }).strict(),
  /** Without next it searches from the start; with it, it goes to the next match (or the previous with back). */
  z
    .object({
      do: z.literal('find'),
      text: z.string().min(1).max(1000),
      next: z.boolean().optional(),
      back: z.boolean().optional(),
    })
    .strict(),
  z.object({ do: z.literal('findEnd') }).strict(),
  /** Without to, it toggles. dock is inside the pane and window is a separate window. */
  z.object({ do: z.literal('devtools'), to: z.enum(['dock', 'window', 'close']).optional() }).strict(),
  z.object({ do: z.literal('external') }).strict(),
  z.object({ do: z.literal('view'), id: z.enum(BROWSER_VIEWS.map((v) => v.id)).nullable() }).strict(),
  z.object({ do: z.literal('scheme'), to: z.enum(['light', 'dark']).nullable() }).strict(),
  z.object({ do: z.literal('fit'), on: z.boolean() }).strict(),
  z.object({ do: z.literal('mute'), on: z.boolean() }).strict(),
  z.object({ do: z.literal('print') }).strict(),
  /** Clears this site's cookies and storage, then reloads. */
  z.object({ do: z.literal('forgetSite') }).strict(),
  /** Answers a dialog raised by the page. id makes sure that only what was seen is answered. */
  z
    .object({
      do: z.literal('answer'),
      id: z.string().max(100),
      ok: z.boolean(),
      text: z.string().max(100_000).optional(),
      user: z.string().max(1000).optional(),
      password: z.string().max(10_000).optional(),
      /** Remembers it as the answer for this site. Without it, this time only. */
      always: z.boolean().optional(),
    })
    .strict(),
  /** Cancels a waiting passkey request, or opens the asking site in the default browser. id is the one seen on screen. */
  z.object({ do: z.literal('passkey'), id: z.string().max(100), to: z.enum(['cancel', 'open']) }).strict(),
  /** Opens a blocked new window or dismisses the notice. */
  z.object({ do: z.literal('popup'), open: z.boolean() }).strict(),
  /** Allows the folder of a file the previewed document could not read, then reloads. path is the one seen on screen. */
  z.object({ do: z.literal('docAllow'), path: FilePath }).strict(),
  /** Reopens localhost on another device (host) or on this computer (null). */
  z.object({ do: z.literal('via'), host: z.string().min(1).max(200).nullable() }).strict(),
  /** Trusts the certificate of a development server on this computer and reopens it. */
  z.object({ do: z.literal('trust') }).strict(),
])
export type BrowserAct = z.infer<typeof BrowserAct>
/** Number of matches and the current one (from 1). */
export type BrowserFound = { active: number; total: number }

/** A file downloaded in my tabs. Quitting the app clears the list, but the files stay. */
export type BrowserDownload = {
  id: string
  name: string
  received: number
  /** 0 if the size is unknown. */
  total: number
  state: 'active' | 'done' | 'failed' | 'cancelled'
}
export const BrowserDownloadAct = z.object({ do: z.enum(['cancel', 'reveal', 'clear']) }).strict()
export type BrowserDownloadAct = z.infer<typeof BrowserDownloadAct>['do']

/** One entry in the history of my tabs. */
export type BrowserVisit = { url: string; title: string; at: number; count: number; icon?: string }
/** Zoom steps (%). Same as Chrome. */
export const BROWSER_ZOOMS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500]
/** A browser that keeps cookies and logins separate. owner marks one created automatically for a project or worktree. */
export type BrowserProfile = { id: string; name: string; owner?: string }
export const BrowserProfileName = z.object({ name: z.string().trim().min(1).max(50) }).strict()
/** The unit that decides the profile of a new tab: the same for all, per project, or per worktree. Same as browserProfileScope in orca. */
export const BROWSER_PROFILE_SCOPES = ['shared', 'project', 'worktree'] as const
export type BrowserProfileScope = (typeof BROWSER_PROFILE_SCOPES)[number]
export const BrowserProfilePick = z.object({ profile: z.string().min(1).max(100) }).strict()
/** Where the new tab was opened. Used to choose the profile and the device on which to open localhost. */
const Place = z.object({ id: z.string().min(1).max(4096), name: z.string().max(300) }).strict()
export const BrowserPlace = z
  .object({ project: Place.optional(), worktree: Place.optional(), host: z.string().min(1).max(200).optional() })
  .strict()
export type BrowserPlace = z.infer<typeof BrowserPlace>
export const BrowserOpen = z.object({ url: z.string().max(8192), at: BrowserPlace.optional() }).strict()
/** The id for the default profile. */
export const DEFAULT_PROFILE = 'default'

/**
 * Browser info reported to sites. native reports Electron as is, and clean removes that mark.
 * In either case, Google login gets it as is, and a few sites that block Electron get it removed.
 */
export const BROWSER_IDENTITIES = ['native', 'clean'] as const
export type BrowserIdentity = (typeof BROWSER_IDENTITIES)[number]

/**
 * With empty home, the new tab screen opens. zoom is the zoom level when none is set for the site.
 * profile is the profile for new tabs, and projects holds the ones chosen per project (before scope).
 */
export type BrowserPrefs = {
  home: string
  zoom: number
  profile: string
  scope: BrowserProfileScope
  projects: Record<string, string>
  identity: BrowserIdentity
}
export const BROWSER_PREFS: BrowserPrefs = {
  home: '',
  zoom: 100,
  profile: DEFAULT_PROFILE,
  scope: 'shared',
  projects: {},
  identity: 'native',
}
export const BrowserPrefsPatch = z
  .object({
    home: z.string().max(8192),
    zoom: z.number().refine((n) => BROWSER_ZOOMS.includes(n)),
    profile: z.string().min(1).max(100),
    scope: z.enum(BROWSER_PROFILE_SCOPES),
    identity: z.enum(BROWSER_IDENTITIES),
    /** Sending null as the profile makes that project follow scope again. */
    project: z.object({ id: z.string().min(1).max(4096), profile: z.string().max(100).nullable() }).strict(),
  })
  .partial()
  .strict()
export type BrowserPrefsPatch = z.infer<typeof BrowserPrefsPatch>

/** Permissions that sites ask for and that are remembered. */
export const BROWSER_PERMISSIONS = [
  'camera',
  'microphone',
  'geolocation',
  'notifications',
  'clipboard-read',
  'midi',
  'window-management',
  'idle-detection',
  'local-network',
] as const
export type BrowserPermission = (typeof BROWSER_PERMISSIONS)[number]
/** Answer for a site. Opening other apps is remembered per app, like `app:zoommtg`. */
export type BrowserSitePermissions = { origin: string; answers: Record<string, boolean> }
/** With allow null, it is forgotten and asked again next time. */
export const BrowserPermissionSet = z
  .object({ origin: z.string().max(300), kind: z.string().max(100), allow: z.boolean().nullable() })
  .strict()
export type BrowserPermissionSet = z.infer<typeof BrowserPermissionSet>

/** Servers running on this computer, shown on the new tab screen. */
export type BrowserServer = { port: number; url: string; title: string }
export const BrowserProbe = z.object({ ports: z.array(z.number().int().min(1).max(65535)).max(100) }).strict()
export const BrowserSearchSet = z.object({ engine: z.enum(BROWSER_SEARCHES) }).strict()

/** Another browser and the profiles in it. The last used profile comes first. */
export type BrowserImportSource = {
  id: string
  name: string
  profiles: { id: string; name: string; account?: string }[]
}
/** Sites with cookies and their counts. */
export type BrowserImportSite = { site: string; cookies: number }
const IMPORT_INTO = z.string().min(1).max(100)
/** into is the Pitter profile to import into. With sites, only those sites' cookies are imported. */
export const BrowserImport = z
  .object({
    source: z.string().min(1).max(50),
    profile: z.string().min(1).max(300),
    into: IMPORT_INTO,
    cookies: z.boolean(),
    history: z.boolean(),
    passwords: z.boolean().optional(),
    sites: z.array(z.string().min(1).max(253)).min(1).max(1000).optional(),
  })
  .strict()
export type BrowserImport = z.infer<typeof BrowserImport>
/** Text of a cookie JSON file exported by another tool. */
export const BrowserImportFile = z.object({ text: z.string(), into: IMPORT_INTO }).strict()
/** no_access: blocked by macOS. no_key: the key could not be obtained from the keychain. busy: that browser keeps using it. empty: there is no data. no_store: this app does not save passwords. */
export type BrowserImportFail = 'no_access' | 'no_key' | 'busy' | 'empty' | 'unreadable' | 'bad_file' | 'no_store'
/** Only the chosen items are present. locked is the number of cookies that could not be decrypted, and skipped is the number left out because they cannot be moved. */
export type BrowserImportDone = {
  cookies?: { imported: number; skipped: number; locked: number } | { failed: BrowserImportFail }
  passwords?: (PasswordMerge & { locked: number }) | { failed: BrowserImportFail }
  history?: { imported: number } | { failed: BrowserImportFail }
}

/** Something an agent asked the user for. id makes sure that only the request that was seen is answered. */
export type BrowserAsk = { id: string } & (
  | { kind: 'handoff'; reason: string }
  | { kind: 'login'; site: string }
  | { kind: 'permission'; site: string; what: string[] }
)

/** Size of the agent page (page coordinates). */
export const BROWSER_AGENT_SIZE = { width: 1280, height: 800 }

/** A space created by an agent. Also sent to registered phones. */
export type BrowserSpaceView = {
  id: string
  name: string
  /**
   * Who is in control (design section 4.1). waiting: waiting for the user's answer.
   * interrupted: a space that ended when Pitter quit. It does not resume.
   */
  state: 'agent' | 'waiting' | 'user' | 'interrupted'
  /** The user is controlling it from a phone or another browser screen, not the Pitter window on the Mac. */
  remote?: true
  ask?: BrowserAsk
  /** A space whose page the agent left behind when it finished. There is no one to hand it back to. */
  kept?: true
  /** Whether a script is running now. */
  running: boolean
  ticket?: string
  /** Member name found by session or ticket. */
  who?: string
  /** The orca session that created the space. It is the ID shown in lists. */
  session?: { hostId: string; sessionId: string }
  pages: BrowserPage[]
  last?: BrowserActivity
}
/** The last action. Typed text and full addresses are not included. */
export type BrowserActivity = {
  at: number
  do: string
  pageId?: string
  /** Host of the address. */
  site?: string
  /** Code for the reason it failed. */
  error?: string
  /** Where it last clicked (page coordinates). */
  point?: { x: number; y: number }
}

/**
 * Why my saved logins cannot be used yet.
 * locked: waiting for the keychain to open. off: it could not be opened, so logins are not saved this time.
 */
export type BrowserLoginState = 'locked' | 'off'
/** All of my tabs and the agent spaces. */
export type BrowserSnapshot = {
  available: boolean
  pages: BrowserPage[]
  spaces: BrowserSpaceView[]
  login?: BrowserLoginState
  downloads?: BrowserDownload[]
  /** Where to search for the words typed in the address bar. */
  search?: BrowserSearch
  prefs?: BrowserPrefs
  /** All except the default profile. */
  profiles?: BrowserProfile[]
}

/**
 * My tabs as read by the phone. here is the tab this phone has borrowed.
 * With locked, the admin lock is on and only the borrowed tab is included.
 */
export type BrowserMine = { available: boolean; pages: BrowserPage[]; here: string[]; locked?: true }

/** The phone gets this without my tabs (pages), login state and downloads. It reads my tabs separately (BrowserMine). */
export type BrowserServerMessage = { v: 1; type: 'browser.changed' } & BrowserSnapshot

/** The text typed in the address bar. */
export const BrowserAnswer = z.object({ ask: z.string().max(100), allow: z.boolean() }).strict()
/** remote: taken from a screen other than the Pitter window on the Mac. */
export const BrowserTake = z.object({ remote: z.boolean().optional() }).strict()
export const BrowserReturn = z.object({ saveSite: z.string().max(300).optional() }).strict()
export const BrowserAddress = z
  .object({
    url: z.string().max(8192),
    /** Text typed in the address bar, so it is searched if it is not an address. */
    typed: z.boolean().optional(),
    /** The device of the worktree being viewed. A localhost address opens on that device. */
    host: z.string().min(1).max(200).optional(),
  })
  .strict()
export type BrowserAddress = z.infer<typeof BrowserAddress>
