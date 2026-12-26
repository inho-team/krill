import { BrowserError } from './browser-url.js'
import { BrowserDocOpen, DOC_SCHEME, type BrowserPage } from '@pitter/protocol'
import { readDocUrl } from './browser-docs.js'
import type { BrowserOwner, PagePatch } from './browser-host.js'

export type Space = {
  id: string
  owner: BrowserOwner
  /** Who is in control now. For my space it is always me. */
  control: BrowserOwner
  name: string
  seq: number
  pages: Map<string, BrowserPage>
}

/** Uses only a web address or a small image embedded in the page as the icon. */
const isIcon = (url: string) =>
  /^https?:/.test(url) ? url.length < 4096 : url.startsWith('data:image/') && url.length < 32_768
export const MAX_PAGES: Record<BrowserOwner, number> = { user: 20, agent: 5 }
/** Maximum number of agent spaces with pages loaded. Each takes about 80 to 90 MB (measured in stage 0). */
const MAX_AGENT_SPACES = 4

/** Agent pages open blank and are then navigated over CDP. */
export const opening = (space: Space, { id, url, profile, doc, via }: BrowserPage) => ({
  pageId: id,
  spaceId: space.id,
  owner: space.owner,
  url: space.control === 'agent' ? 'about:blank' : url,
  ...(profile ? { profile } : {}),
  ...(doc ? { doc: true as const } : {}),
  ...(via ? { via } : {}),
})

export type SavedTab = { url: string; profile?: string; via?: string; doc?: BrowserDocOpen }
/** The name in a preview address stops working when the app quits. Records only the file and makes a new one when reopened. */
export const savedOf = ({ url, profile, doc, via }: BrowserPage): SavedTab =>
  doc
    ? { url: '', doc: { hostId: doc.hostId, worktreeId: doc.worktreeId, path: doc.path } }
    : { url, ...(profile ? { profile } : {}), ...(via ? { via } : {}) }
/** Name of the values remembered per site. All previews count as the same place. */
export const siteOf = (url: string) => (readDocUrl(url) ? 'preview' : (URL.parse(url)?.host ?? ''))
/** For tabs of the default profile, records only the address. */
export function savedTab(raw: unknown): SavedTab {
  const v = (typeof raw === 'object' && raw ? raw : { url: raw }) as {
    url?: unknown
    profile?: unknown
    doc?: unknown
    via?: unknown
  }
  const doc = BrowserDocOpen.safeParse(v.doc)
  if (doc.success) return { url: '', doc: doc.data }
  return {
    url: String(v.url),
    ...(typeof v.profile === 'string' ? { profile: v.profile } : {}),
    ...(typeof v.via === 'string' ? { via: v.via } : {}),
  }
}

/** Fields that are written when a value arrives and cleared when null or false arrives. */
const TOGGLED = ['view', 'prompt', 'passkey', 'devtools', 'audible', 'muted'] as const

/** A page with the changes reported by the side showing it. */
export function patched(page: BrowserPage, all: PagePatch): BrowserPage {
  const { error, trustable, view, prompt, passkey, devtools, audible, muted, icon, ...patch } = all
  const next: BrowserPage = { ...page, ...patch }
  if (patch.loading && !page.loading) next.loads = (page.loads ?? 0) + 1
  if (page.doc) retitleDoc(next, page.doc, patch.url)
  if (error) next.error = error
  else if (error === null) {
    delete next.error
    delete next.trustable
    delete next.blocked
  }
  if (trustable) next.trustable = true
  const toggled = { view, prompt, passkey, devtools, audible, muted }
  for (const k of TOGGLED) {
    const v = toggled[k]
    if (v) Object.assign(next, { [k]: v })
    else if (v === null || v === false) delete next[k]
  }
  // After moving to another site, do not show the previous site's icon.
  if (patch.url && URL.parse(patch.url)?.host !== URL.parse(page.url)?.host) delete next.icon
  if (icon && isIcon(icon)) next.icon = icon
  return next
}

function retitleDoc(next: BrowserPage, doc: NonNullable<BrowserPage['doc']>, url: string | undefined): void {
  const path = (url && readDocUrl(url)?.path) || doc.path
  next.doc = { ...doc, path }
  // For images and PDFs without a title, the address arrives as the title.
  if (!next.title || next.title.startsWith(`${DOC_SCHEME}:`)) next.title = path.split('/').at(-1)!
}

/** Checks whether an idle space may be woken. An error beyond the limit. */
export function checkAwake(space: Space, all: Iterable<Space>): void {
  const awake = (s: Space) => [...s.pages.values()].some((p) => !p.sleeping)
  if (space.owner === 'user' || awake(space)) return
  const busy = [...all].filter((s) => s.owner === 'agent' && awake(s)).length
  if (busy >= MAX_AGENT_SPACES)
    throw new BrowserError(
      'limit_reached',
      `Up to ${MAX_AGENT_SPACES} agent spaces can be used. Open one after another space ends.`,
    )
}

/** The tab address to use when reopening. */
export const savedTabs = (space: Space) =>
  [...space.pages.values()]
    .filter((p) => p.doc || /^https?:/.test(p.url))
    .map((p) => (p.doc || p.profile || p.via ? savedOf(p) : p.url))

/** A page created anew because its cookie store changed. Leaves behind the back and forward history and errors. */
export function moved(page: BrowserPage, at: { profile?: string; via?: string }, url: string): BrowserPage {
  const { id, title, view, muted, remote } = page
  return {
    id,
    url,
    title: url === page.url ? title : '',
    loading: false,
    canGoBack: false,
    ...(view ? { view } : {}),
    ...(muted ? { muted } : {}),
    ...(remote ? { remote } : {}),
    ...at,
  }
}
