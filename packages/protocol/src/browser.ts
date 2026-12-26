import * as z from 'zod'
import { FilePath } from './files.js'
import type { PasswordMerge } from './passwords.js'

/** 내 브라우저 탭 하나. id는 `me-p1`처럼 공간과 번호로 만들고 번호는 다시 쓰지 않는다. */
export type BrowserPage = {
  id: string
  url: string
  title: string
  loading: boolean
  /** 연 뒤로 다시 읽은 횟수. loading이 잠깐 켜졌다 꺼진 것을 놓쳐도 페이지가 새로 그려졌음을 안다. */
  loads?: number
  canGoBack: boolean
  canGoForward?: boolean
  /** 확대 비율(%). 100이면 없다. 사이트마다 기억한다. */
  zoom?: number
  /** 흉내 내는 화면 크기(BROWSER_VIEWS의 id). */
  view?: BrowserViewId
  /** 사이트에 알리는 색 구성. 없으면 이 컴퓨터의 설정을 따른다. */
  scheme?: 'light' | 'dark'
  /** 넓은 페이지를 칸의 너비에 맞춰 줄여 본다. 사이트마다 기억한다. */
  fit?: true
  /** 사이트 아이콘의 주소. 그림은 서버가 받아 준다. */
  icon?: string
  /** 소리를 내는 중. */
  audible?: true
  /** 사용자가 소리를 껐다. */
  muted?: true
  /** 개발자 도구를 칸 안에 붙여 열었다. */
  devtools?: true
  /** 페이지가 답을 기다리는 창. */
  prompt?: PageAsk
  /** 페이지가 패스키나 보안 키를 기다린다. from은 물은 곳의 출처다. */
  passkey?: { id: string; from: string }
  /** 사용자가 누르지 않아 막은 새 창의 주소. */
  blocked?: string
  /** 앱을 다시 켠 뒤 아직 열지 않았거나, 오래 보지 않아 메모리에서 내린 탭. 볼 때 연다. */
  sleeping?: true
  /** 열지 못했거나 멈춘 이유. */
  error?: { code: number; text: string }
  /** 이 컴퓨터의 개발 서버라 인증서를 믿고 열 수 있다. */
  trustable?: true
  /** 쿠키와 로그인을 따로 두는 프로필. 없으면 기본 프로필이다. */
  profile?: string
  /** localhost를 이 컴퓨터가 아니라 이 기기에서 연다. 쿠키도 따로 둔다. */
  via?: string
  /** 이 페이지를 새 창으로 연 페이지. */
  openerId?: string
  /** 뒤에서 열린 새 창(⌘클릭). */
  background?: true
  /** 로그인을 저장할 사이트. 사용자가 조작하는 에이전트 공간의 페이지에만 있다. */
  site?: string
  /** 폰에 빌려줘서 이 컴퓨터의 창에는 보이지 않는다. */
  remote?: true
  /** 웹 주소 대신 워크트리의 파일을 미리 보는 탭. */
  doc?: BrowserDoc
}

/** 미리보기 주소의 앞부분. 뒤에 탭마다 다른 무작위 이름과 파일의 경로가 붙는다. */
export const DOC_SCHEME = 'pitter-preview'
/** path는 워크트리 안의 상대 경로로, 문서 안의 링크를 따라가면 바뀐다. */
export type BrowserDoc = { hostId: string; worktreeId: string; path: string; problem?: DocProblem }
/**
 * 문서나 문서가 쓰는 파일을 읽지 못한 이유. denied면 문서의 폴더 밖이라 사용자가 허락해야 한다.
 * unreachable: 기기에 닿지 못했다.
 */
export type DocProblem = {
  why: 'denied' | 'too_large' | 'missing' | 'changed' | 'update' | 'unreachable'
  path: string
}
/** 사람에게 보일 주소. 미리보기 탭은 파일의 경로다. */
export const addressOf = (page: Pick<BrowserPage, 'url' | 'doc'>) => page.doc?.path ?? page.url
/** 연 컴퓨터 자신을 가리키는 이름(URL의 hostname). */
export const isLoopbackHost = (hostname: string) => /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/i.test(hostname)
/** 기기에 닿지 못했을 때의 오류 번호(ERR_PROXY_CONNECTION_FAILED). */
export const DEVICE_UNREACHABLE = -130
/** 브라우저에서 볼 수 있는 파일. */
export const canPreview = (path: string) =>
  /\.(html?|pdf|svg|png|jpe?g|gif|webp|avif|bmp|ico|mp4|webm|mov|mp3|wav|m4a|ogg)$/i.test(path)
export const BrowserDocOpen = z
  .object({ hostId: z.string().min(1).max(200), worktreeId: z.string().min(1).max(4096), path: FilePath })
  .strict()
export type BrowserDocOpen = z.infer<typeof BrowserDocOpen>

/** 페이지가 띄운 창이나 로그인 요청. from은 물은 곳의 출처다. */
export type PageAsk = { id: string; from: string } & (
  | { kind: 'alert' | 'confirm'; text: string }
  | { kind: 'prompt'; text: string; value: string }
  /** retry: 앞서 적은 것이 틀렸다. */
  | { kind: 'auth'; retry?: true }
  /** what은 BROWSER_PERMISSIONS의 이름들. */
  | { kind: 'permission'; what: string[] }
  /** 미리보는 문서에서 누른 웹 링크. 문서가 읽은 것을 주소에 실어 보낼 수 있어 주소를 보이고 묻는다. */
  | { kind: 'link'; url: string }
  /** 다른 앱을 여는 링크. app은 그 앱의 이름이고, 이 컴퓨터가 모르면 없다. */
  | { kind: 'app'; scheme: string; app?: string }
  /** 보안 키에 든 이 사이트의 계정이 여럿이다. 답의 text는 고른 것의 순서(0부터)다. */
  | { kind: 'account'; site: string; accounts: { name: string; detail?: string }[] }
)

/** 화면 크기 흉내. 크기와 배율은 orca(Chrome 개발자 도구)와 같다. */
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

/** 페이지에 시키는 일. 주소를 옮기는 것과 닫는 것은 따로 있다. */
export const BrowserAct = z.discriminatedUnion('do', [
  z.object({ do: z.literal('forward') }).strict(),
  z.object({ do: z.literal('stop') }).strict(),
  z.object({ do: z.literal('hardReload') }).strict(),
  z.object({ do: z.literal('zoom'), to: z.enum(['in', 'out', 'reset']) }).strict(),
  /** next가 없으면 처음부터 찾고, 있으면 찾던 것의 다음(back이면 이전)으로 간다. */
  z
    .object({
      do: z.literal('find'),
      text: z.string().min(1).max(1000),
      next: z.boolean().optional(),
      back: z.boolean().optional(),
    })
    .strict(),
  z.object({ do: z.literal('findEnd') }).strict(),
  /** to가 없으면 열고 닫는다. dock은 칸 안, window는 따로 창이다. */
  z.object({ do: z.literal('devtools'), to: z.enum(['dock', 'window', 'close']).optional() }).strict(),
  z.object({ do: z.literal('external') }).strict(),
  z.object({ do: z.literal('view'), id: z.enum(BROWSER_VIEWS.map((v) => v.id)).nullable() }).strict(),
  z.object({ do: z.literal('scheme'), to: z.enum(['light', 'dark']).nullable() }).strict(),
  z.object({ do: z.literal('fit'), on: z.boolean() }).strict(),
  z.object({ do: z.literal('mute'), on: z.boolean() }).strict(),
  z.object({ do: z.literal('print') }).strict(),
  /** 이 사이트의 쿠키와 저장한 것을 지우고 다시 읽는다. */
  z.object({ do: z.literal('forgetSite') }).strict(),
  /** 페이지가 띄운 창에 답한다. id는 본 것에만 답하게 하는 값이다. */
  z
    .object({
      do: z.literal('answer'),
      id: z.string().max(100),
      ok: z.boolean(),
      text: z.string().max(100_000).optional(),
      user: z.string().max(1000).optional(),
      password: z.string().max(10_000).optional(),
      /** 이 사이트의 답으로 기억한다. 없으면 이번만이다. */
      always: z.boolean().optional(),
    })
    .strict(),
  /** 기다리는 패스키 요청을 취소하거나, 물은 사이트를 기본 브라우저에서 연다. id는 화면에서 본 것이다. */
  z.object({ do: z.literal('passkey'), id: z.string().max(100), to: z.enum(['cancel', 'open']) }).strict(),
  /** 막은 새 창을 열거나 알림을 지운다. */
  z.object({ do: z.literal('popup'), open: z.boolean() }).strict(),
  /** 미리보는 문서가 읽지 못한 파일의 폴더를 허락하고 다시 읽는다. path는 화면에서 본 것이다. */
  z.object({ do: z.literal('docAllow'), path: FilePath }).strict(),
  /** localhost를 다른 기기에서(host), 또는 이 컴퓨터에서(null) 다시 연다. */
  z.object({ do: z.literal('via'), host: z.string().min(1).max(200).nullable() }).strict(),
  /** 이 컴퓨터 개발 서버의 인증서를 믿고 다시 연다. */
  z.object({ do: z.literal('trust') }).strict(),
])
export type BrowserAct = z.infer<typeof BrowserAct>
/** 찾은 수와 지금 보는 번호(1부터). */
export type BrowserFound = { active: number; total: number }

/** 내 탭에서 받은 파일. 앱을 끄면 목록이 사라지고 파일은 남는다. */
export type BrowserDownload = {
  id: string
  name: string
  received: number
  /** 크기를 모르면 0. */
  total: number
  state: 'active' | 'done' | 'failed' | 'cancelled'
}
export const BrowserDownloadAct = z.object({ do: z.enum(['cancel', 'reveal', 'clear']) }).strict()
export type BrowserDownloadAct = z.infer<typeof BrowserDownloadAct>['do']

/** 내 탭의 방문 기록 하나. */
export type BrowserVisit = { url: string; title: string; at: number; count: number; icon?: string }
/** 확대 단계(%). Chrome과 같다. */
export const BROWSER_ZOOMS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500]
/** 쿠키와 로그인을 따로 두는 브라우저. owner는 프로젝트나 워크트리에 맞춰 스스로 만든 것이다. */
export type BrowserProfile = { id: string; name: string; owner?: string }
export const BrowserProfileName = z.object({ name: z.string().trim().min(1).max(50) }).strict()
/** 새 탭의 프로필을 정하는 단위: 모두 같게, 프로젝트마다, 워크트리마다. orca의 browserProfileScope와 같다. */
export const BROWSER_PROFILE_SCOPES = ['shared', 'project', 'worktree'] as const
export type BrowserProfileScope = (typeof BROWSER_PROFILE_SCOPES)[number]
export const BrowserProfilePick = z.object({ profile: z.string().min(1).max(100) }).strict()
/** 새 탭을 연 자리. 프로필과, localhost를 열 기기를 고르는 데 쓴다. */
const Place = z.object({ id: z.string().min(1).max(4096), name: z.string().max(300) }).strict()
export const BrowserPlace = z
  .object({ project: Place.optional(), worktree: Place.optional(), host: z.string().min(1).max(200).optional() })
  .strict()
export type BrowserPlace = z.infer<typeof BrowserPlace>
export const BrowserOpen = z.object({ url: z.string().max(8192), at: BrowserPlace.optional() }).strict()
/** 기본 프로필을 가리키는 id. */
export const DEFAULT_PROFILE = 'default'

/**
 * 사이트에 알리는 브라우저 정보. native는 Electron이라고 그대로 알리고, clean은 그 표시를 뺀다.
 * 어느 쪽이든 Google 로그인에는 그대로, Electron을 막는 몇 사이트에는 빼고 알린다.
 */
export const BROWSER_IDENTITIES = ['native', 'clean'] as const
export type BrowserIdentity = (typeof BROWSER_IDENTITIES)[number]

/**
 * home이 빈 글이면 새 탭 화면을 연다. zoom은 사이트마다 정하지 않았을 때의 확대 비율이다.
 * profile은 새 탭의 프로필이고, projects는 프로젝트마다 따로 고른 것이다(scope보다 먼저다).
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
    /** 프로필을 null로 보내면 그 프로젝트는 다시 scope를 따른다. */
    project: z.object({ id: z.string().min(1).max(4096), profile: z.string().max(100).nullable() }).strict(),
  })
  .partial()
  .strict()
export type BrowserPrefsPatch = z.infer<typeof BrowserPrefsPatch>

/** 사이트에 물어보고 기억하는 권한. */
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
/** 사이트의 답. 다른 앱 열기는 `app:zoommtg`처럼 앱마다 기억한다. */
export type BrowserSitePermissions = { origin: string; answers: Record<string, boolean> }
/** allow가 null이면 잊고 다음에 다시 묻는다. */
export const BrowserPermissionSet = z
  .object({ origin: z.string().max(300), kind: z.string().max(100), allow: z.boolean().nullable() })
  .strict()
export type BrowserPermissionSet = z.infer<typeof BrowserPermissionSet>

/** 새 탭 화면에 보일, 이 컴퓨터에서 실행 중인 서버. */
export type BrowserServer = { port: number; url: string; title: string }
export const BrowserProbe = z.object({ ports: z.array(z.number().int().min(1).max(65535)).max(100) }).strict()
export const BrowserSearchSet = z.object({ engine: z.enum(BROWSER_SEARCHES) }).strict()

/** 다른 브라우저 하나와 그 안의 프로필. 마지막에 쓰던 프로필이 맨 앞이다. */
export type BrowserImportSource = {
  id: string
  name: string
  profiles: { id: string; name: string; account?: string }[]
}
/** 쿠키가 있는 사이트와 그 수. */
export type BrowserImportSite = { site: string; cookies: number }
const IMPORT_INTO = z.string().min(1).max(100)
/** into는 넣을 Pitter 프로필. sites를 주면 그 사이트의 쿠키만 가져온다. */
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
/** 다른 도구가 내보낸 쿠키 JSON 파일의 글. */
export const BrowserImportFile = z.object({ text: z.string(), into: IMPORT_INTO }).strict()
/** no_access: macOS가 막음. no_key: 키체인에서 키를 받지 못함. busy: 그 브라우저가 계속 쓰는 중. empty: 자료가 없음. no_store: 이 앱은 비밀번호를 저장하지 않음. */
export type BrowserImportFail = 'no_access' | 'no_key' | 'busy' | 'empty' | 'unreadable' | 'bad_file' | 'no_store'
/** 고른 항목만 있다. locked는 풀지 못한 쿠키, skipped는 옮길 수 없어 뺀 쿠키의 수다. */
export type BrowserImportDone = {
  cookies?: { imported: number; skipped: number; locked: number } | { failed: BrowserImportFail }
  passwords?: (PasswordMerge & { locked: number }) | { failed: BrowserImportFail }
  history?: { imported: number } | { failed: BrowserImportFail }
}

/** 에이전트가 사용자에게 부탁한 일. id는 본 요청에만 답하게 하는 값이다. */
export type BrowserAsk = { id: string } & (
  | { kind: 'handoff'; reason: string }
  | { kind: 'login'; site: string }
  | { kind: 'permission'; site: string; what: string[] }
)

/** 에이전트 페이지의 크기(페이지 좌표). */
export const BROWSER_AGENT_SIZE = { width: 1280, height: 800 }

/** 에이전트가 만든 공간. 등록한 폰에도 보낸다. */
export type BrowserSpaceView = {
  id: string
  name: string
  /**
   * 누가 조작하는지(설계 4.1절). waiting: 사용자의 답을 기다린다.
   * interrupted: Pitter를 끄면서 끝난 공간. 이어서 실행하지 않는다.
   */
  state: 'agent' | 'waiting' | 'user' | 'interrupted'
  /** 사용자가 맥의 Pitter 창이 아니라 폰이나 다른 브라우저 화면에서 조작한다. */
  remote?: true
  ask?: BrowserAsk
  /** 에이전트가 일을 끝내며 페이지를 남긴 공간. 돌려줄 곳이 없다. */
  kept?: true
  /** 지금 스크립트를 실행하는 중인지. */
  running: boolean
  ticket?: string
  /** 세션이나 티켓으로 찾은 팀원 이름. */
  who?: string
  /** 공간을 만든 orca 세션. 목록에 나오는 ID다. */
  session?: { hostId: string; sessionId: string }
  pages: BrowserPage[]
  last?: BrowserActivity
}
/** 마지막 동작. 적은 글과 전체 주소는 담지 않는다. */
export type BrowserActivity = {
  at: number
  do: string
  pageId?: string
  /** 주소의 호스트. */
  site?: string
  /** 실패한 이유의 코드. */
  error?: string
  /** 마지막으로 누른 자리(페이지 좌표). */
  point?: { x: number; y: number }
}

/**
 * 저장한 내 로그인을 아직 쓸 수 없는 이유.
 * locked: 키체인이 열리기를 기다린다. off: 열지 못해 이번에는 로그인을 저장하지 않는다.
 */
export type BrowserLoginState = 'locked' | 'off'
/** 내 탭 전체와 에이전트 공간. */
export type BrowserSnapshot = {
  available: boolean
  pages: BrowserPage[]
  spaces: BrowserSpaceView[]
  login?: BrowserLoginState
  downloads?: BrowserDownload[]
  /** 주소 줄에 적은 말을 찾을 곳. */
  search?: BrowserSearch
  prefs?: BrowserPrefs
  /** 기본 프로필을 뺀 나머지. */
  profiles?: BrowserProfile[]
}

/**
 * 폰이 읽는 내 탭. here는 이 폰이 빌려 쓰는 탭이다.
 * locked면 관리 잠금이 걸려 있어 빌린 탭만 들어 있다.
 */
export type BrowserMine = { available: boolean; pages: BrowserPage[]; here: string[]; locked?: true }

/** 폰에는 내 탭(pages), 로그인 상태, 받은 파일을 빼고 보낸다. 내 탭은 폰이 따로 읽는다(BrowserMine). */
export type BrowserServerMessage = { v: 1; type: 'browser.changed' } & BrowserSnapshot

/** 주소 줄에 적은 글. */
export const BrowserAnswer = z.object({ ask: z.string().max(100), allow: z.boolean() }).strict()
/** remote: 맥의 Pitter 창이 아닌 화면에서 가져온다. */
export const BrowserTake = z.object({ remote: z.boolean().optional() }).strict()
export const BrowserReturn = z.object({ saveSite: z.string().max(300).optional() }).strict()
export const BrowserAddress = z
  .object({
    url: z.string().max(8192),
    /** 주소 줄에 적은 글이라, 주소가 아니면 검색한다. */
    typed: z.boolean().optional(),
    /** 보고 있는 워크트리의 기기. localhost 주소면 그 기기에서 연다. */
    host: z.string().min(1).max(200).optional(),
  })
  .strict()
export type BrowserAddress = z.infer<typeof BrowserAddress>
