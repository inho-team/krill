import type { ComputerAppRef } from '@pitter/protocol'

// 앱 ID는 macOS의 번들 ID, Windows의 프로세스 이름이다. 대소문자는 가리지 않는다.

/** 앱 ID 하나, 또는 점으로 이어지는 그 아래 전부(`x.*`). */
type Rule = { why: string; ids: string[] }

const SELF = '사용자의 승인 화면을 누를 수 있다'
const PASSWORDS = '비밀번호가 보인다'
const SETTINGS = '앱 권한을 바꿀 수 있다'
const SHELL = '셸 전체를 허용하는 것과 같다. pitter terminal을 쓴다'

const MAC: Rule[] = [
  { why: SELF, ids: ['dev.pitter.*', 'dev.krill.*', 'com.stablyai.orca.*'] },
  {
    why: PASSWORDS,
    // 앞의 여덟 묶음은 orca가 막는 목록과 같다.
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
      // 권한과 암호를 묻는 시스템 창.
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
  { why: '앱을 서로 구분할 수 없다', ids: ['applicationframehost'] },
]

const matches = (rule: string, id: string) =>
  rule.endsWith('.*') ? id === rule.slice(0, -2) || id.startsWith(rule.slice(0, -1)) : id === rule

/** 항상 막는 앱이면 이유. */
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
/** 허용하면 열린 모든 탭에 통하는 앱. 카드에 그 사실을 적는다. */
export const isBrowser = (id: string): boolean => BROWSERS.some((b) => matches(b, id.toLowerCase()))

/** 꺼진 앱을 가리키는 값이면 켜진 뒤에 가질 ID. 이름으로는 어느 앱인지 정할 수 없다. */
export function appToLaunch(app: string, platform: string): ComputerAppRef | undefined {
  const id =
    platform === 'win32'
      ? /^[A-Za-z]:\\(?:[^\\/:*?"<>|]+\\)*([^\\/:*?"<>|]+)\.exe$/i.exec(app)?.[1]
      : /^[A-Za-z0-9-]+(\.[A-Za-z0-9_-]+)+$/.exec(app)?.[0]
  return id ? { id, name: id } : undefined
}
