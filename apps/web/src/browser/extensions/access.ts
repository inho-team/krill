// Turns the permissions an extension asks for into readable words. The categories are ported from orca's (MIT)
// browser-extension-permission-warnings.ts (source: packages/orca-client/NOTICE.md). Chrome does not announce permissions without words (storage, alarms and so on) either.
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

/** `*://*.example.com/*` means example.com. undefined for all sites. */
export function siteOf(pattern: string): string | undefined {
  const host = pattern === '<all_urls>' ? '*' : (/^[^:]+:\/\/([^/]*)/.exec(pattern)?.[1] ?? '')
  return host === '*' || host === '' ? undefined : host.replace(/^\*\./, '')
}

/** Names are listed up to this many; the rest are given as a count. */
const SITES = 3

export function accessLines(permissions: string[], hosts: string[], t: Translate): string[] {
  const kinds = new Set(permissions.flatMap((p) => (Object.hasOwn(WARNINGS, p) ? [WARNINGS[p as Known]] : [])))
  // The read-and-change permission includes the read permission.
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

/** Whether it uses something that does not work in Pitter yet. */
export const needsLogin = (permissions: string[]) => permissions.some((p) => p === 'identity' || p === 'identity.email')
