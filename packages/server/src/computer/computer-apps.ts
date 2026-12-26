import type { ComputerAppRef } from '@pitter/protocol'

// An app ID is the bundle ID on macOS and the process name on Windows. Case does not matter.

/** One app ID, or everything under it joined by dots (`x.*`). */
type Rule = { why: string; ids: string[] }

const SELF = "It could press the user's approval screen"
const PASSWORDS = 'Passwords are visible'
const SETTINGS = 'It could change app permissions'
const SHELL = 'It is the same as allowing the whole shell. Use pitter terminal'

const MAC: Rule[] = [
  { why: SELF, ids: ['dev.pitter.*', 'dev.krill.*', 'com.stablyai.orca.*'] },
  {
    why: PASSWORDS,
    // The first eight groups match the list orca blocks.
    ids: [
      'com.1password.*',
      'com.agilebits.*',
      'com.bitwarden.*',
      'com.dashlane.*',
      'com.lastpass.*',
      'com.nordsec.nordpass.*',
      'me.proton.pass.*',
      'com.apple.passwords',
      'com.apple.keychainaccess',
      'org.keepassxc.*',
    ],
  },
  {
    why: SETTINGS,
    ids: [
      'com.apple.systempreferences',
      // System windows that ask for permission or a password.
      'com.apple.securityagent',
      'com.apple.usernotificationcenter',
      'com.apple.accessibility.universalaccessauthwarn',
    ],
  },
  {
    why: SHELL,
    ids: [
      'com.apple.terminal',
      'com.googlecode.iterm2',
      'com.mitchellh.ghostty',
      'org.alacritty',
      'io.alacritty',
      'net.kovidgoyal.kitty',
      'com.github.wez.wezterm',
      'dev.warp.*',
      'co.zeit.hyper',
      'org.tabby',
      'com.raphaelamorim.rio',
      'com.cmuxterm.app',
    ],
  },
]

const WINDOWS: Rule[] = [
  { why: SELF, ids: ['pitter', 'krill', 'krill-screen', 'krill screen', 'orca', 'orca computer use'] },
  {
    why: PASSWORDS,
    ids: [
      '1password',
      'bitwarden',
      'dashlane',
      'lastpass',
      'nordpass',
      'proton pass',
      'protonpass',
      'keepassxc',
      'keepass',
    ],
  },
  { why: SETTINGS, ids: ['systemsettings', 'consent', 'credentialuibroker'] },
  {
    why: SHELL,
    ids: [
      'windowsterminal',
      'windowsterminalpreview',
      'cmd',
      'powershell',
      'powershell_ise',
      'pwsh',
      'conhost',
      'openconsole',
      'wsl',
      'wezterm-gui',
      'alacritty',
      'mintty',
      'warp',
      'tabby',
      'hyper',
    ],
  },
  { why: 'Its apps cannot be told apart', ids: ['applicationframehost'] },
]

const matches = (rule: string, id: string) =>
  rule.endsWith('.*') ? id === rule.slice(0, -2) || id.startsWith(rule.slice(0, -1)) : id === rule

/** If the app is always blocked, the reason. */
export function blockedApp(id: string, platform: string): string | undefined {
  const key = id.toLowerCase()
  return (platform === 'win32' ? WINDOWS : MAC).find((r) => r.ids.some((x) => matches(x, key)))?.why
}

const BROWSERS = [
  'com.apple.safari.*',
  'com.apple.safaritechnologypreview',
  'com.google.chrome.*',
  'org.chromium.chromium',
  'com.microsoft.edgemac.*',
  'com.brave.browser.*',
  'com.vivaldi.vivaldi',
  'com.operasoftware.*',
  'org.mozilla.*',
  'company.thebrowser.*',
  'com.openai.atlas',
  'ai.perplexity.comet',
  'com.naver.whale',
  'chrome',
  'msedge',
  'firefox',
  'brave',
  'vivaldi',
  'opera',
  'whale',
  'arc',
  'zen',
]
/** Apps where one permission covers every open tab. The card says so. */
export const isBrowser = (id: string): boolean => BROWSERS.some((b) => matches(b, id.toLowerCase()))

/** If the value points to an app that is not running, the ID it will have once running. A name does not settle which app it is. */
export function appToLaunch(app: string, platform: string): ComputerAppRef | undefined {
  const id =
    platform === 'win32'
      ? /^[A-Za-z]:\\(?:[^\\/:*?"<>|]+\\)*([^\\/:*?"<>|]+)\.exe$/i.exec(app)?.[1]
      : /^[A-Za-z0-9-]+(\.[A-Za-z0-9_-]+)+$/.exec(app)?.[0]
  return id ? { id, name: id } : undefined
}
