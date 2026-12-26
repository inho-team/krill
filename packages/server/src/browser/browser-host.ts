import type { Cdp, Mouse, Operator, Rect } from '@pitter/browser'
import type {
  BrowserAct,
  BrowserDownload,
  BrowserDownloadAct,
  BrowserFound,
  BrowserIdentity,
  BrowserLoginState,
  BrowserPage,
  LogLevel,
  PasswordMerge,
  PasswordRow,
} from '@pitter/protocol'
import type { RouteProxy } from './browser-route.js'

// The contract between the side that actually shows pages (Electron) and the server.

/** The service decides what is remembered per site and which new windows are blocked. The rest is done as is by whoever shows the page. */
export type HostAct = Exclude<BrowserAct, { do: 'zoom' | 'popup' | 'scheme' | 'fit' | 'docAllow' | 'via' }>
/** View remembered per site. zoom is a percentage. */
export type SiteDisplay = { zoom: number; scheme?: 'light' | 'dark'; fit?: true }

/** The side that actually shows pages (Electron). It knows nothing of spaces and limits and only does what it is told. */
/** Cookies read from another browser or a file. Values are left out of logs and errors. */
export type ImportedCookie = {
  name: string
  value: string
  domain: string
  path: string
  hostOnly?: boolean
  secure?: boolean
  httpOnly?: boolean
  sameSite?: 'unspecified' | 'no_restriction' | 'lax' | 'strict'
  expirationDate?: number
}

export interface BrowserHost {
  bind(events: BrowserHostEvents): void
  /** profile exists only on my pages. Without it, the default profile. With doc, shows a worktree file cut off from the outside. */
  open(p: {
    pageId: string
    spaceId: string
    owner: BrowserOwner
    url: string
    profile?: string
    doc?: true
    /** Opens localhost on this device. */
    via?: string
  }): void
  navigate(pageId: string, url: string): void
  back(pageId: string): void
  reload(pageId: string): void
  act(pageId: string, a: HostAct): void | Promise<BrowserFound | void>
  /** Applies the site's view to this page. */
  display(pageId: string, d: SiteDisplay): void
  /** The browser information given to sites changed. Open pages use it from the next load. */
  identify(): void
  /** Fetches a site icon with my browser's connection. undefined if it is not an image. */
  icon(url: string, at?: { profile?: string; via?: string }): Promise<{ type: string; data: Uint8Array } | undefined>
  /** Deletes all cookies and site data of one profile. */
  clearData(profile?: string): Promise<void>
  /** Puts cookies into a profile and gives the number added. Overwrites ones in the same place. */
  addCookies(cookies: ImportedCookie[], profile?: string): Promise<number>
  /** Puts passwords into a profile. undefined if this app does not store passwords. */
  addPasswords(rows: PasswordRow[], profile?: string): Promise<PasswordMerge | undefined>
  /** Removes a profile and its saved sign-ins. Called after all its pages are closed. */
  dropProfile(profile: string): Promise<void>
  download(id: string, a: Exclude<BrowserDownloadAct, 'clear'>): void
  close(pageId: string): void
  /** CDP channel of an agent page. Completes when the page can take commands. My pages are refused. */
  cdp(pageId: string): Promise<Cdp>
  /** Attaches to my page over CDP only while picking an element. Call done when finished. Agent pages are refused. */
  inspect(pageId: string): Promise<{ cdp: Cdp; done(): void }>
  /**
   * While picking an element, keeps mouse presses and releases from reaching the page and reports where the left press was. Call done when finished.
   * With keys, also blocks C and S pressed on the page and reports where the mouse was pointing.
   */
  holdMouse(pageId: string, keys?: boolean): Mouse & { done(): void }
  /** Gives the page input focus. */
  focus(pageId: string): void
  /** Image (base64 PNG) of the visible area. An empty string if it cannot be captured. The area is in the page's CSS px. */
  shot(pageId: string, rect: Rect): Promise<string>
  /** Changes who controls the space. For the user it can be placed in the Pitter window; for the agent or a remote screen it is detached from the window right away. */
  control(spaceId: string, who: Operator): void
  /** Lends my page to a phone. Detaches it from the Pitter window and draws it out of sight; once returned it can be placed in the window again. */
  lend(pageId: string, on: boolean): void
  /** Page size fitted to a remote screen or the UI check. Takes the id of a space or page. It goes back when null or when control changes hands. */
  resize(id: string, size: { width: number; height: number } | null): void
  /** Asks the user about dialogs on a page the user controls. */
  message(pageId: string, d: { type: string; message: string }): Promise<boolean>
  /** Copies the cookies and localStorage of just one site to another space and gives the number moved. */
  copyLogin(from: string, to: string, site: string): Promise<number>
  /** Deletes a sign-in file that could not be opened and starts saving anew. */
  resetLogin(): void
  /** My tabs opened on this computer, including sleeping ones. Extensions see them as the tab list. */
  listed?(tabs: { id: string; profile: string; url: string; title: string }[]): void
  /** Deletes the space's sign-in storage and downloaded files. Called after all its pages are closed. */
  dropSpace(spaceId: string): Promise<void>
}

export type BrowserOwner = 'user' | 'agent'
export type PagePatch = Partial<
  Pick<BrowserPage, 'url' | 'title' | 'loading' | 'canGoBack' | 'canGoForward' | 'icon'>
> & {
  /** null clears the error. */
  error?: BrowserPage['error'] | null
  trustable?: true
  /** null to remove it. */
  view?: BrowserPage['view'] | null
  prompt?: BrowserPage['prompt'] | null
  passkey?: BrowserPage['passkey'] | null
  devtools?: boolean
  audible?: boolean
  muted?: boolean
}

/** from is the file and line number that wrote the line. */
export type PageConsole = { level: LogLevel; text: string; from?: string }

export interface BrowserHostEvents {
  state(pageId: string, patch: PagePatch): void
  /** The page opens a new window. Gives the id of a new page in the same space, or undefined to refuse. */
  popup(openerId: string, url: string, background: boolean): string | undefined
  /** A new window was blocked because the user did not press anything. */
  blocked(pageId: string, url: string): void
  /** Opens a link or search text chosen from the right-click menu in a new tab. */
  openFrom(pageId: string, target: { url: string } | { search: string }, background: boolean): void
  /** Changes the zoom with a shortcut. */
  zoomBy(pageId: string, to: 'in' | 'out' | 'reset'): void
  /** The view to use for the site of this address. */
  displayOf(url: string): SiteDisplay
  identity(): BrowserIdentity
  /** The answer the user gave before in my tab. undefined if never asked. */
  answered(origin: string, kind: string): boolean | undefined
  remember(origin: string, kinds: string[], allow: boolean): void
  downloads(list: BrowserDownload[]): void
  /** Gives the file at a preview address. */
  readDoc(req: { url: string; range?: string | undefined; signal: AbortSignal }): Promise<Response>
  /** A preview tab started loading its document anew. Clears what could not be read before. */
  docStarted(pageId: string): void
  /** The page of a new window exists and can be attached over CDP. Reported for both my pages and agent pages. */
  opened(pageId: string): void
  /** My page that had not been viewed for long was unloaded from memory. When it is opened again, its back and forward history is restored too. */
  napped(pageId: string): void
  /** Time until a tab that is not viewed is unloaded. 0 means never. */
  restHours(): number
  /** The tab that opened this one, or a tab this one opened, still exists. Unloading would cut the link between them. */
  linked(pageId: string): boolean
  /** The page closed itself. */
  closed(pageId: string): void
  /** routed: a request from a page that opens localhost on another device. */
  allows(url: string, routed?: boolean): boolean
  /** The proxy that leads to this device. */
  route(hostId: string): Promise<RouteProxy>
  /** An agent page asks for permission. undefined if the user does not answer. */
  permission(pageId: string, site: string, what: string[]): Promise<boolean | undefined>
  /** A line my page wrote to the console. */
  console(pageId: string, m: PageConsole): void
  /** A tab opened by an extension. Opens the extension's own screens too. Throws beyond the limit. */
  openTab(o: { profile: string; url: string; background: boolean }): string
  closeTab(pageId: string): void
  profileName(profile: string): string | undefined
  /** Whether my saved sign-ins can be used. */
  login(state: BrowserLoginState | 'ready'): void
}
