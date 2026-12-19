/** main → 화면 명령(메뉴·단축키). */
export type DesktopCommand = 'new-terminal' | 'close-tab' | 'settings'
export const COMMAND_CHANNEL = 'krill:command'
export const CAFFEINATE_GET = 'krill:caffeinate:get'
export const CAFFEINATE_SET = 'krill:caffeinate:set'
export const REMOTE_CONNECT = 'krill:remote:connect'
export const REMOTE_GET = 'krill:remote:get'
export const NOTIFY_CHANNEL = 'krill:notify'
/** 화면 → main: 세션 토큰(동기). 실행 인자로 넘기면 프로세스 목록에 보인다. */
export const TOKEN_GET = 'krill:token:get'
