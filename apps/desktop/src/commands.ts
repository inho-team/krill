/** main → 화면 명령(메뉴·단축키). */
export type DesktopCommand = 'new-terminal' | 'close-tab' | 'settings'
export const COMMAND_CHANNEL = 'krill:command'
export const CAFFEINATE_GET = 'krill:caffeinate:get'
export const CAFFEINATE_SET = 'krill:caffeinate:set'
