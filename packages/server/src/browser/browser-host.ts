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

// 페이지를 실제로 띄우는 쪽(Electron)과 서버가 주고받는 약속.

/** 사이트마다 기억하는 것과 막은 새 창은 서비스가 정한다. 나머지는 페이지를 띄운 쪽이 그대로 한다. */
export type HostAct = Exclude<BrowserAct, { do: 'zoom' | 'popup' | 'scheme' | 'fit' | 'docAllow' | 'via' }>
/** 사이트마다 기억하는 보기. zoom은 확대 비율(%)이다. */
export type SiteDisplay = { zoom: number; scheme?: 'light' | 'dark'; fit?: true }

/** 페이지를 실제로 띄우는 쪽(Electron). 공간과 한도는 모르고 시키는 일만 한다. */
/** 다른 브라우저나 파일에서 읽은 쿠키. 값은 로그와 오류에 담지 않는다. */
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
  /** profile은 내 페이지에만 있다. 없으면 기본 프로필이다. doc이면 워크트리의 파일을 밖과 끊어 보인다. */
  open(p: {
    pageId: string
    spaceId: string
    owner: BrowserOwner
    url: string
    profile?: string
    doc?: true
    /** localhost를 이 기기에서 연다. */
    via?: string
  }): void
  navigate(pageId: string, url: string): void
  back(pageId: string): void
  reload(pageId: string): void
  act(pageId: string, a: HostAct): void | Promise<BrowserFound | void>
  /** 사이트의 보기를 이 페이지에 적용한다. */
  display(pageId: string, d: SiteDisplay): void
  /** 사이트에 알리는 브라우저 정보가 바뀌었다. 열린 페이지는 다음에 읽을 때부터 쓴다. */
  identify(): void
  /** 사이트 아이콘을 내 브라우저의 통신으로 받는다. 그림이 아니면 undefined. */
  icon(url: string, at?: { profile?: string; via?: string }): Promise<{ type: string; data: Uint8Array } | undefined>
  /** 한 프로필의 쿠키와 사이트 데이터를 모두 지운다. */
  clearData(profile?: string): Promise<void>
  /** 쿠키를 프로필에 넣고 넣은 수를 준다. 같은 자리의 것은 덮는다. */
  addCookies(cookies: ImportedCookie[], profile?: string): Promise<number>
  /** 비밀번호를 프로필에 넣는다. 이 앱이 비밀번호를 저장하지 않으면 undefined다. */
  addPasswords(rows: PasswordRow[], profile?: string): Promise<PasswordMerge | undefined>
  /** 프로필과 저장한 로그인을 없앤다. 페이지를 모두 닫은 뒤 부른다. */
  dropProfile(profile: string): Promise<void>
  download(id: string, a: Exclude<BrowserDownloadAct, 'clear'>): void
  close(pageId: string): void
  /** 에이전트 페이지의 CDP 통로. 페이지가 명령을 받을 수 있을 때 끝난다. 내 페이지는 거절한다. */
  cdp(pageId: string): Promise<Cdp>
  /** 요소를 고르는 동안만 내 페이지에 CDP로 붙는다. 다 쓰면 done을 부른다. 에이전트 페이지는 거절한다. */
  inspect(pageId: string): Promise<{ cdp: Cdp; done(): void }>
  /**
   * 요소를 고르는 동안 마우스의 누름과 뗌이 페이지에 가지 않게 막고, 왼쪽 누름의 자리를 알린다. 다 쓰면 done을 부른다.
   * keys면 페이지에서 누른 C와 S도 막고, 마우스가 가리키던 자리를 알린다.
   */
  holdMouse(pageId: string, keys?: boolean): Mouse & { done(): void }
  /** 페이지에 입력 초점을 준다. */
  focus(pageId: string): void
  /** 화면에 보이는 자리의 그림(base64 PNG). 찍지 못하면 빈 글. 자리는 페이지의 CSS px다. */
  shot(pageId: string, rect: Rect): Promise<string>
  /** 공간을 조작하는 쪽을 바꾼다. 사용자면 Pitter 창에 놓을 수 있고, 에이전트나 원격이면 바로 창에서 뗀다. */
  control(spaceId: string, who: Operator): void
  /** 내 페이지를 폰에 빌려준다. Pitter 창에서 떼어 보이지 않는 곳에 그리고, 돌려받으면 다시 창에 놓을 수 있다. */
  lend(pageId: string, on: boolean): void
  /** 원격 화면이나 UI 검사에 맞춘 페이지 크기. 공간이나, 빌려준 내 페이지의 id를 받는다. null이거나 조작하는 쪽이 바뀌면 원래대로 돌아간다. */
  resize(id: string, size: { width: number; height: number } | null): void
  /** 사용자가 조작하는 페이지의 경고 창을 사용자에게 묻는다. */
  message(pageId: string, d: { type: string; message: string }): Promise<boolean>
  /** 한 사이트의 쿠키와 localStorage만 다른 공간으로 복사하고 옮긴 수를 준다. */
  copyLogin(from: string, to: string, site: string): Promise<number>
  /** 열지 못한 로그인 파일을 지우고 새로 저장하기 시작한다. */
  resetLogin(): void
  /** 이 컴퓨터에서 여는 내 탭. 잠든 것도 들어 있다. 확장 프로그램이 탭의 목록으로 본다. */
  listed?(tabs: { id: string; profile: string; url: string; title: string }[]): void
  /** 공간의 로그인 저장소와 받은 파일을 지운다. 페이지를 모두 닫은 뒤 부른다. */
  dropSpace(spaceId: string): Promise<void>
}

export type BrowserOwner = 'user' | 'agent'
export type PagePatch = Partial<
  Pick<BrowserPage, 'url' | 'title' | 'loading' | 'canGoBack' | 'canGoForward' | 'icon'>
> & {
  /** null이면 오류를 지운다. */
  error?: BrowserPage['error'] | null
  trustable?: true
  /** 없앨 때는 null. */
  view?: BrowserPage['view'] | null
  prompt?: BrowserPage['prompt'] | null
  passkey?: BrowserPage['passkey'] | null
  devtools?: boolean
  audible?: boolean
  muted?: boolean
}

/** from은 줄을 남긴 파일과 줄 번호. */
export type PageConsole = { level: LogLevel; text: string; from?: string }

export interface BrowserHostEvents {
  state(pageId: string, patch: PagePatch): void
  /** 페이지가 새 창을 연다. 같은 공간의 새 페이지 id를 주거나, 거절하면 undefined. */
  popup(openerId: string, url: string, background: boolean): string | undefined
  /** 사용자가 누르지 않아 새 창을 막았다. */
  blocked(pageId: string, url: string): void
  /** 우클릭 메뉴에서 고른 링크나 찾을 말을 새 탭으로 연다. */
  openFrom(pageId: string, target: { url: string } | { search: string }, background: boolean): void
  /** 단축키로 확대를 바꾼다. */
  zoomBy(pageId: string, to: 'in' | 'out' | 'reset'): void
  /** 이 주소의 사이트에서 쓸 보기. */
  displayOf(url: string): SiteDisplay
  identity(): BrowserIdentity
  /** 내 탭에서 사용자가 전에 한 답. 물은 적이 없으면 undefined. */
  answered(origin: string, kind: string): boolean | undefined
  remember(origin: string, kinds: string[], allow: boolean): void
  downloads(list: BrowserDownload[]): void
  /** 미리보기 주소의 파일을 준다. */
  readDoc(req: { url: string; range?: string | undefined; signal: AbortSignal }): Promise<Response>
  /** 미리보기 탭이 문서를 새로 읽기 시작했다. 앞서 읽지 못한 것은 지운다. */
  docStarted(pageId: string): void
  /** 새 창의 페이지가 만들어져 CDP로 붙을 수 있다. 내 페이지와 에이전트 페이지 모두 알린다. */
  opened(pageId: string): void
  /** 오래 보지 않은 내 페이지를 메모리에서 내렸다. 다시 볼 때 open을 받으면 앞뒤 기록까지 되살린다. */
  napped(pageId: string): void
  /** 보지 않은 탭을 내릴 때까지의 시간. 0이면 내리지 않는다. */
  restHours(): number
  /** 이 탭을 연 탭이나 이 탭이 연 탭이 남아 있다. 내리면 둘 사이가 끊긴다. */
  linked(pageId: string): boolean
  /** 페이지가 스스로 닫혔다. */
  closed(pageId: string): void
  /** routed: localhost를 다른 기기에서 여는 페이지의 요청이다. */
  allows(url: string, routed?: boolean): boolean
  /** 이 기기로 가는 프록시. */
  route(hostId: string): Promise<RouteProxy>
  /** 에이전트 페이지가 권한을 요청한다. 사용자가 답하지 않으면 undefined. */
  permission(pageId: string, site: string, what: string[]): Promise<boolean | undefined>
  /** 내 페이지가 콘솔에 남긴 줄. */
  console(pageId: string, m: PageConsole): void
  /** 확장 프로그램이 여는 탭. 확장의 화면도 연다. 한도를 넘으면 던진다. */
  openTab(o: { profile: string; url: string; background: boolean }): string
  closeTab(pageId: string): void
  profileName(profile: string): string | undefined
  /** 저장한 내 로그인을 쓸 수 있는지. */
  login(state: BrowserLoginState | 'ready'): void
}
