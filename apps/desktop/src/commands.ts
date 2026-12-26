/** main → screen commands (menu and shortcuts). */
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
/** Shortcuts pressed while viewing a browser page. The browser tab being viewed takes them. */
export type BrowserCommand = 'browser-find' | 'browser-address' | 'browser-history' | 'browser-pick' | 'browser-copy'
export const COMMAND_CHANNEL = 'pitter:command'
export const CAFFEINATE_GET = 'pitter:caffeinate:get'
export const CAFFEINATE_SET = 'pitter:caffeinate:set'
export const REMOTE_CONNECT = 'pitter:remote:connect'
export const REMOTE_GET = 'pitter:remote:get'
/** main → screen: the address of a link pressed in a message. */
export const MAIL_LINK = 'pitter:mail:link'
export const NOTIFY_CHANNEL = 'pitter:notify'
/** screen → main: bounds for my browser page (null detaches it) and a still image of it. */
export const BROWSER_PLACE = 'pitter:browser:place'
/** page of my tab → main: prompt() (synchronous). */
export const BROWSER_PROMPT = 'pitter:browser:prompt'
/** main → screen: address of the link under the mouse. */
export const BROWSER_HOVER = 'pitter:browser:hover'
export const BROWSER_CAPTURE = 'pitter:browser:capture'
/** screen → main: puts what was picked on the page on the clipboard. While focus is on the page, the screen cannot write to the clipboard. */
export const BROWSER_COPY = 'pitter:browser:copy'
/** screen → main: inserts dictated text into the focused field of the page. Answers whether it was inserted. */
export const BROWSER_INSERT = 'pitter:browser:insert'
/** main → screen: focus entered the placed page. Presses on the page do not reach the screen. */
export const BROWSER_FOCUS = 'pitter:browser:focus'
/** screen → main: session token (synchronous). Passed as a launch argument, it would show in the process list. */
export const TOKEN_GET = 'pitter:token:get'
export const NETWORK_GET = 'pitter:network:get'
export const NETWORK_SET = 'pitter:network:set'
/** screen → main: manages saved logins. main → screen: asks whether to save, and pages that could not be filled. */
export const PASSWORDS = 'pitter:browser:passwords'
export const PASSWORD_OFFERS = 'pitter:browser:passwords:offers'
export const PASSWORD_UNFILLED = 'pitter:browser:passwords:unfilled'
/** screen → main: manages extensions. main → screen: bring this tab forward. Other notifications keep orca's channel names. */
export const EXTENSIONS = 'pitter:browser:extensions'
export const EXTENSION_SHOW = 'pitter:browser:extensions:show'
export const DESKTOP_GET = 'pitter:desktop:get'
export const DESKTOP_PATCH = 'pitter:desktop:patch'
export const UPDATE_NOW = 'pitter:desktop:update'
/** Tells the screen that a new app version was found or downloaded. */
export const UPDATE_NEWS = 'pitter:desktop:update:news'
