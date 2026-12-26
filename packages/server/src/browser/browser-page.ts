import { BrowserError } from './browser-url.js'
import { BrowserDocOpen, DOC_SCHEME, type BrowserPage } from '@pitter/protocol'
import { readDocUrl } from './browser-docs.js'
import type { BrowserOwner, PagePatch } from './browser-host.js'

export type Space = {
  id: string
  owner: BrowserOwner
  /** 지금 조작하는 쪽. 내 공간은 늘 나다. */
  control: BrowserOwner
  name: string
  seq: number
  pages: Map<string, BrowserPage>
}

/** 웹 주소이거나 페이지에 든 작은 그림만 아이콘으로 쓴다. */
const isIcon = (url: string) =>
  /^https?:/.test(url) ? url.length < 4096 : url.startsWith('data:image/') && url.length < 32_768
export const MAX_PAGES: Record<BrowserOwner, number> = { user: 20, agent: 5 }
/** 페이지가 떠 있는 에이전트 공간의 최대 수. 하나에 80~90MB쯤 든다(0단계 측정). */
const MAX_AGENT_SPACES = 4

/** 에이전트 페이지는 빈 채로 띄운 뒤 CDP로 옮긴다. */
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
/** 미리보기 주소의 이름은 앱을 끄면 쓸 수 없다. 파일만 적어 두고 다시 열 때 새로 만든다. */
export const savedOf = ({ url, profile, doc, via }: BrowserPage): SavedTab =>
  doc
    ? { url: '', doc: { hostId: doc.hostId, worktreeId: doc.worktreeId, path: doc.path } }
    : { url, ...(profile ? { profile } : {}), ...(via ? { via } : {}) }
/** 사이트마다 기억하는 값의 이름. 미리보기는 모두 같은 곳으로 본다. */
export const siteOf = (url: string) => (readDocUrl(url) ? 'preview' : (URL.parse(url)?.host ?? ''))
/** 기본 프로필의 탭은 주소만 적어 둔다. */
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

/** 값이 오면 적고, null이나 false가 오면 지우는 칸. */
const TOGGLED = ['view', 'prompt', 'passkey', 'devtools', 'audible', 'muted'] as const

/** 띄우는 쪽이 알린 변화를 적은 페이지. */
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
  // 다른 사이트로 옮기면 앞 사이트의 아이콘을 보이지 않는다.
  if (patch.url && URL.parse(patch.url)?.host !== URL.parse(page.url)?.host) delete next.icon
  if (icon && isIcon(icon)) next.icon = icon
  return next
}

function retitleDoc(next: BrowserPage, doc: NonNullable<BrowserPage['doc']>, url: string | undefined): void {
  const path = (url && readDocUrl(url)?.path) || doc.path
  next.doc = { ...doc, path }
  // 제목이 없는 그림이나 PDF는 주소가 제목으로 온다.
  if (!next.title || next.title.startsWith(`${DOC_SCHEME}:`)) next.title = path.split('/').at(-1)!
}

/** 쉬던 공간을 깨워도 되는지 본다. 넘으면 오류다. */
export function checkAwake(space: Space, all: Iterable<Space>): void {
  const awake = (s: Space) => [...s.pages.values()].some((p) => !p.sleeping)
  if (space.owner === 'user' || awake(space)) return
  const busy = [...all].filter((s) => s.owner === 'agent' && awake(s)).length
  if (busy >= MAX_AGENT_SPACES)
    throw new BrowserError(
      'limit_reached',
      `에이전트 공간은 ${MAX_AGENT_SPACES}개까지 쓸 수 있다. 다른 공간이 끝난 뒤 연다.`,
    )
}

/** 다시 열 때 쓸 탭의 주소. */
export const savedTabs = (space: Space) =>
  [...space.pages.values()]
    .filter((p) => p.doc || /^https?:/.test(p.url))
    .map((p) => (p.doc || p.profile || p.via ? savedOf(p) : p.url))

/** 쿠키를 두는 곳을 바꿔 새로 만든 페이지. 앞뒤 기록과 오류는 두고 간다. */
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
