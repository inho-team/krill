// 확장이 청한 권한을 사람이 읽을 말로 바꾼다. 분류는 orca(MIT)의 browser-extension-permission-warnings.ts를
// 옮겼다(출처: packages/orca-client/NOTICE.md). 말이 없는 권한(storage, alarms 등)은 크롬도 알리지 않는다.
import type { Translate } from '../../i18n/index.js'

const WARNINGS = {
  tabs: 'history',
  webNavigation: 'history',
  declarativeNetRequestFeedback: 'history',
  history: 'historyWrite',
  bookmarks: 'bookmarks',
  clipboardRead: 'clipboardRead',
  clipboardWrite: 'clipboardWrite',
  downloads: 'downloads',
  nativeMessaging: 'nativeMessaging',
  notifications: 'notifications',
  privacy: 'privacy',
  management: 'management',
  proxy: 'proxy',
  contentSettings: 'contentSettings',
  geolocation: 'geolocation',
  topSites: 'topSites',
  debugger: 'debugger',
  declarativeNetRequest: 'blockContent',
  desktopCapture: 'screenCapture',
  tabCapture: 'screenCapture',
  'identity.email': 'email',
} as const
type Known = keyof typeof WARNINGS

/** `*://*.example.com/*`는 example.com이다. 모든 사이트면 undefined. */
export function siteOf(pattern: string): string | undefined {
  const host = pattern === '<all_urls>' ? '*' : (/^[^:]+:\/\/([^/]*)/.exec(pattern)?.[1] ?? '')
  return host === '*' || host === '' ? undefined : host.replace(/^\*\./, '')
}

/** 이만큼까지만 이름을 적고 나머지는 수로 적는다. */
const SITES = 3

export function accessLines(permissions: string[], hosts: string[], t: Translate): string[] {
  const kinds = new Set(permissions.flatMap((p) => (Object.hasOwn(WARNINGS, p) ? [WARNINGS[p as Known]] : [])))
  // 읽고 바꾸는 권한이 읽는 권한을 담는다.
  if (kinds.has('historyWrite')) kinds.delete('history')
  const all = hosts.map(siteOf)
  const sites = [...new Set(all.filter((h) => h !== undefined))]
  const where = !hosts.length
    ? []
    : all.includes(undefined)
      ? [t('extensions.access.allSites')]
      : sites.length > SITES
        ? [t('extensions.access.moreSites', { hosts: sites.slice(0, SITES).join(', '), n: sites.length - SITES })]
        : [t('extensions.access.sites', { hosts: sites.join(', ') })]
  return [...where, ...[...kinds].map((k) => t(`extensions.access.${k}`))]
}

/** Pitter에서 아직 되지 않는 것을 쓰는지. */
export const needsLogin = (permissions: string[]) => permissions.some((p) => p === 'identity' || p === 'identity.email')
