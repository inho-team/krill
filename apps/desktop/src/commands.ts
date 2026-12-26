/** main → 화면 명령(메뉴·단축키). */
export type DesktopCommand =
  | 'new-terminal'
  | 'new-browser'
  | 'reopen-tab'
  | 'close-tab'
  | 'tab-forward'
  | 'tab-back'
  | 'tab-commit'
  | 'settings'
  | 'reload'
  | 'quick-move'
  | BrowserCommand
/** 브라우저 페이지를 보며 누른 단축키. 보던 브라우저 탭이 받는다. */
export type BrowserCommand = 'browser-find' | 'browser-address' | 'browser-history' | 'browser-pick' | 'browser-copy'
export const COMMAND_CHANNEL = 'pitter:command'
export const CAFFEINATE_GET = 'pitter:caffeinate:get'
export const CAFFEINATE_SET = 'pitter:caffeinate:set'
export const REMOTE_CONNECT = 'pitter:remote:connect'
export const REMOTE_GET = 'pitter:remote:get'
export const NOTIFY_CHANNEL = 'pitter:notify'
/** 화면 → main: 내 브라우저 페이지를 놓을 자리(null이면 뗀다)와 정지 화면. */
export const BROWSER_PLACE = 'pitter:browser:place'
/** 내 탭의 페이지 → main: prompt()(동기). */
export const BROWSER_PROMPT = 'pitter:browser:prompt'
/** main → 화면: 마우스를 올린 링크의 주소. */
export const BROWSER_HOVER = 'pitter:browser:hover'
export const BROWSER_CAPTURE = 'pitter:browser:capture'
/** 화면 → main: 페이지에서 고른 것을 클립보드에 넣는다. 초점이 페이지에 있으면 화면은 클립보드에 쓸 수 없다. */
export const BROWSER_COPY = 'pitter:browser:copy'
/** 화면 → main: 받아쓴 글을 페이지에서 고른 칸에 넣는다. 넣었는지 답한다. */
export const BROWSER_INSERT = 'pitter:browser:insert'
/** main → 화면: 놓은 페이지에 초점이 들어갔다. 페이지를 누른 것은 화면에 오지 않는다. */
export const BROWSER_FOCUS = 'pitter:browser:focus'
/** 화면 → main: 세션 토큰(동기). 실행 인자로 넘기면 프로세스 목록에 보인다. */
export const TOKEN_GET = 'pitter:token:get'
export const NETWORK_GET = 'pitter:network:get'
export const NETWORK_SET = 'pitter:network:set'
/** 화면 → main: 저장한 로그인을 다룬다. main → 화면: 저장할지 묻는 것, 채우지 못한 페이지. */
export const PASSWORDS = 'pitter:browser:passwords'
export const PASSWORD_OFFERS = 'pitter:browser:passwords:offers'
export const PASSWORD_UNFILLED = 'pitter:browser:passwords:unfilled'
/** 화면 → main: 확장 프로그램을 다룬다. main → 화면: 이 탭을 앞으로. 나머지 알림은 orca의 채널 이름 그대로다. */
export const EXTENSIONS = 'pitter:browser:extensions'
export const EXTENSION_SHOW = 'pitter:browser:extensions:show'
export const DESKTOP_GET = 'pitter:desktop:get'
export const DESKTOP_PATCH = 'pitter:desktop:patch'
export const UPDATE_NOW = 'pitter:desktop:update'
/** 앱의 새 버전을 찾았거나 받았다고 화면에 알린다. */
export const UPDATE_NEWS = 'pitter:desktop:update:news'
