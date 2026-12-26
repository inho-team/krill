import { usePitterSettings } from './SettingsProvider.js'
import { mcpCatalog } from '@pitter/orca-client/mcp-catalog'
import { encodingKeywords } from './diff-encoding.js'
import { actions, actionLabel, localOnly } from './bindings.js'
import { hostPreferenceKeys, type PreferenceKey } from '@pitter/protocol'
import { visiblePreference, preferenceGroups, type PreferencePage } from './preference-groups.js'
import { useCoarsePointer } from '../mobile/layout.js'
import { useEffect, useRef, useState } from 'react'
import { translator, useI18n } from '../i18n/index.js'
import { SearchIcon } from '../theme/icons.js'
import './settings.css'

import { pages, groups, type SettingsSection } from './settings-pages.js'
export type { SettingsSection } from './settings-pages.js'
export function SettingsNav({
  section,
  onSection,
  local,
}: {
  section: SettingsSection
  onSection(s: SettingsSection, target?: string): void
  local: boolean
}) {
  const touch = useCoarsePointer()
  const { settings } = usePitterSettings()
  const { t, lang } = useI18n()
  const other = translator(lang === 'ko' ? 'en' : 'ko')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const search = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.shiftKey ||
        e.altKey ||
        e.code !== 'KeyF' ||
        !(navigator.platform.startsWith('Mac') ? e.metaKey : e.ctrlKey)
      )
        return
      if ((e.target as Element)?.closest?.('.binding-key[aria-pressed=true]')) return
      if (document.querySelectorAll('[aria-modal=true]').length > 1) return
      e.preventDefault()
      input.current?.focus()
      input.current?.select()
    }
    window.addEventListener('keydown', search)
    return () => window.removeEventListener('keydown', search)
  }, [])
  const [query, setQuery] = useState('')
  const fold = (s: string) => s.toLowerCase().replace(/\s/g, '')
  const q = fold(query)
  function available(id: SettingsSection, key: string) {
    if (id === 'desktop') {
      if ((key === 'computerAwakeMode' || key === 'keepScreenOn') && !window.pitter?.caffeinate) return false
      if (
        ['showMenuBarIcon', 'minimizeToTrayOnClose', 'automaticUpdateMode', 'updateDelayDays', 'updateNow'].includes(
          key,
        ) &&
        !window.pitter?.desktopOptions
      )
        return false
      if (
        (key === 'showMenuBarIcon' && window.pitter?.platform !== 'darwin') ||
        (key === 'minimizeToTrayOnClose' && window.pitter?.platform === 'darwin')
      )
        return false
    }
    if (!local && key === 'gitDefaults') return false
    if (!local && (key === 'restore' || key === 'pairingQr')) return false
    return true
  }
  const matches = (id: SettingsSection) => {
    const title = t(`settings.${id}`)
    if (fold(title).includes(q) || fold(other(`settings.${id}`)).includes(q)) return title
    for (const key of pages[id].items) {
      if (!available(id, key)) continue
      const label = t(`settings.${key}`)
      if (fold(label).includes(q) || fold(other(`settings.${key}`)).includes(q)) return label
    }
    return aliasMatch(id, title)
  }
  function aliasMatch(id: SettingsSection, title: string) {
    if (
      id === 'dictation' &&
      fold(t('voice.setup') + other('voice.setup') + 'speech voice model 음성 모델').includes(q)
    )
      return t('voice.setup')
    if (id === 'daemons') {
      for (const key of ['screenSwitch.name', 'daemonLink.start', 'cliDevice.install'] as const) {
        if (fold(t(key)).includes(q) || fold(other(key)).includes(q)) return t(key)
      }
    }
    if (id === 'mcp' && mcpCatalog.some((entry) => fold(entry.name).includes(q))) return t('settings.mcpCatalog')
    if (id === 'terminal' && ['d2coding', 'jetbrainsmono'].some((s) => s.includes(q))) return t('settings.terminalFont')
    if (
      id === 'history' &&
      ['claude', 'codex', 'opencode', 'muse', 'stats', 'analytics', '통계', '캐시'].some((s) => s.includes(q))
    )
      return title
    if (id === 'ai' && ['claude', 'codex', 'gemini', 'antigravity'].some((s) => s.includes(q))) return title
  }
  type Entry = { id: SettingsSection; match: string; target?: string }
  function addPreferences(id: SettingsSection, entries: Entry[]) {
    if (q && local && id === 'conversation') {
      const label = t('settings.chatPermissions')
      if (fold(label + other('settings.chatPermissions') + 'nativeChatPermissionMode').includes(q))
        entries.push({ id, match: label, target: 'chatPermissions' })
    }
    if (q && id in preferenceGroups) {
      for (const keys of Object.values(preferenceGroups[id as PreferencePage]) as (readonly PreferenceKey[])[]) {
        for (const key of keys) {
          if (!visiblePreference(key, local)) continue
          if (key === 'promptCacheTtlMs' && !settings.promptCacheTimerEnabled) continue
          const label = t(`settings.${key}`)
          const words = fold(
            label +
              other(`settings.${key}`) +
              key +
              (key === 'pinnedWorktreePlacement'
                ? 'showPinnedWorktreesInGroups 즐겨찾기 고정 목록'
                : key === 'diffFileEncoding'
                  ? encodingKeywords
                  : ''),
          )
          if (words.includes(q)) entries.push({ id, match: label, target: key })
        }
      }
    }
  }
  function addDirectLinks(id: SettingsSection, entries: Entry[]) {
    if (q && (id === 'mobileAccess' || id === 'emulator')) {
      for (const key of pages[id].items) {
        const label = t(`settings.${key}`)
        if (
          fold(label + other(`settings.${key}`) + (key === 'phonePairing' ? 'Tailscale Cloudflare QR' : '')).includes(q)
        ) {
          if (entries[0]?.match === label) entries.shift()
          entries.push({ id, match: label, target: key })
        }
      }
    }
    if (q && (id === 'plugins' || id === 'dictation')) {
      const direct =
        id === 'plugins'
          ? (['pluginDev', 'pluginBrowse'] as const)
          : (['voiceTest', 'terminalConfirmBeforeInsert'] as const)
      for (const key of direct) {
        const label = t(`settings.${key}`)
        const alias = key === 'pluginDev' ? 'devPluginPaths plugins.devLoad plugins.devUnload' : key
        if (fold(label + other(`settings.${key}`) + alias).includes(q)) {
          if (entries[0]?.match === label) entries.shift()
          entries.push({ id, match: label, target: key })
        }
      }
    }
  }
  function addCommands(id: SettingsSection, entries: Entry[]) {
    if (q && id === 'shortcuts') {
      for (const key of actions) {
        if (!local && localOnly(key)) continue
        const label = actionLabel(key, t)
        if (fold(label + actionLabel(key, other)).includes(q)) entries.push({ id, match: label, target: key })
      }
    }
    if (q && id === 'hostOptions') {
      for (const key of hostPreferenceKeys) {
        const label = t(`hostPrefs.${key}`)
        if (fold(label + other(`hostPrefs.${key}`)).includes(q))
          entries.push({ id, match: label, target: 'host-' + (key === 'shellNames' ? 'inheritShell' : key) })
      }
    }
  }
  const results = groups
    .map(([name, ids]) => ({
      name,
      rows: ids.flatMap((id) => {
        if (id === 'dev' && (!import.meta.env.DEV || !local)) return []
        if (
          !local &&
          (name === 'tools' ||
            [
              'mobileAccess',
              'history',
              'providers',
              'guide',
              'privacy',
              'desktop',
              'advanced',
              'floating',
              'quick',
              'cleanup',
              'launch',
              'projects',
              'taskFilters',
              'dictation',
              'hostOptions',
            ].includes(id))
        )
          return []
        const match = matches(id)
        const entries: Entry[] = match ? [{ id, match }] : []
        addPreferences(id, entries)
        addDirectLinks(id, entries)
        addCommands(id, entries)
        return entries
      }),
    }))
    .filter((g) => g.rows.length)
  function pick(id: SettingsSection, target?: string) {
    setQuery('')
    onSection(id, target)
  }
  return (
    <>
      <label className="settings-search field-box">
        <SearchIcon size={15} />
        <input
          ref={input}
          type="search"
          autoFocus={!touch}
          aria-label={t('settings.search')}
          placeholder={t('settings.search')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) {
              e.stopPropagation()
              return
            }
            if (e.key === 'Escape' && query) {
              e.preventDefault()
              setQuery('')
            }
            const first = results[0]?.rows[0]
            if (e.key === 'Enter' && q && first) {
              e.preventDefault()
              pick(first.id, first.target)
            }
          }}
        />
      </label>
      <div className="settings-links">
        {!results.length && <p role="status">{t('settings.empty')}</p>}
        {results.map(({ name, rows }) => (
          <div key={name}>
            <div className="settings-group">{t(`settings.${name}`)}</div>
            {rows.map(({ id, match, target }) => {
              const Icon = pages[id].icon
              const title = t(`settings.${id}`)
              return (
                <button
                  key={target ?? id}
                  aria-current={section === id ? 'page' : undefined}
                  onClick={() => pick(id, target)}
                >
                  <Icon size={16} stroke={1.8} />
                  <span>
                    {title}
                    {match !== title && <small>{match}</small>}
                  </span>
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </>
  )
}
