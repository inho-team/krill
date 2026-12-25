import { usePitterSettings } from './SettingsProvider.js'
import { mcpCatalog } from '@pitter/orca-client/mcp-catalog'
import { encodingKeywords } from './diff-encoding.js'
import { actions, actionLabel, localOnly } from './bindings.js'
import { hostPreferenceKeys, type PreferenceKey } from '@pitter/protocol'
import { visiblePreference, preferenceGroups, type PreferencePage } from './preference-groups.js'
import {
  PhoneIcon,
  GlobeIcon,
  LayersIcon,
  WrenchIcon,
  WorktreeIcon,
  MicIcon,
  MonitorIcon,
  BranchIcon,
  FileIcon,
  ThoughtIcon,
} from '../theme/icons.js'
import { useCoarsePointer } from '../mobile/layout.js'
import { useEffect, useRef, useState } from 'react'
import { translator, useI18n } from '../i18n/index.js'
import { AgentIcon, BellIcon, GearIcon, KeyboardIcon, PlugIcon, SearchIcon, TerminalIcon } from '../theme/icons.js'
import './settings.css'

const pages = {
  guide: { icon: LayersIcon, items: ['guideAgent', 'guideNotifications', 'guideProjects', 'guideServices'] },
  fonts: { icon: FileIcon, items: ['appFontFamily', 'appFontSize', 'codeFontSmoothing', 'localFonts', 'resetFonts'] },
  general: {
    icon: GearIcon,
    items: [
      'theme',
      'theme.dark',
      'theme.light',
      'theme.system',
      'leftSidebarAppearanceMode',
      'leftSidebarTintColor',
      'leftSidebarTintOpacity',
      'appRailAutoHide',
      'newTabMenuLayout',
      'ctrlTabOrderMode',
      'accent',
      'language',
      'sendKey',
      'newline',
      'restore',
    ],
  },
  notifications: {
    icon: BellIcon,
    items: ['notify.needsYou', 'notify.workDone', 'notify.inbox', 'notify.pushPr', 'notify.dnd'],
  },
  terminal: {
    icon: TerminalIcon,
    items: [
      'terminalFont',
      'cursorStyle',
      'block',
      'bar',
      'underline',
      'cursorBlink',
      'terminalWordSeparator',
      'customRows',
      'scrollback',
      'terminalShell',
      'terminalColors',
      'customThemes',
      'importTheme',
      'dividerColor',
    ],
  },
  linkRouting: { icon: GlobeIcon, items: [] },
  conversation: { icon: ThoughtIcon, items: [] },
  editor: { icon: FileIcon, items: [] },
  review: { icon: BranchIcon, items: ['gitDefaults'] },
  shortcuts: { icon: KeyboardIcon, items: ['terminalShortcutPolicy', 'closeDialog', 'breakLine'] },
  history: {
    icon: LayersIcon,
    items: [
      'historyProvider',
      'historyRange',
      'historyScope',
      'historyTrack',
      'historyDaily',
      'historyCost',
      'historySessions',
      'historyModel',
      'historyProject',
      'historyTokens',
    ],
  },
  ai: { icon: AgentIcon, items: ['alert80', 'handoff', 'stopAt50'] },
  providers: { icon: AgentIcon, items: ['providerOrder', 'providerPause', 'providerNames'] },
  profiles: { icon: MonitorIcon, items: ['newProfile'] },
  permissions: { icon: MonitorIcon, items: ['accessibility', 'screenshots'] },
  emulator: {
    icon: MonitorIcon,
    items: ['emulatorEnable', 'emulatorMode', 'emulatorDefault', 'emulatorRecent', 'emulatorExamples', 'emulatorTools'],
  },
  links: { icon: PlugIcon, items: ['stopLink'] },
  taskFilters: { icon: LayersIcon, items: ['taskRepos', 'taskTeams', 'taskFuture'] },
  integrations: { icon: PlugIcon, items: ['servicesList'] },
  plugins: {
    icon: PlugIcon,
    items: [
      'toolEnable',
      'pluginDev',
      'pluginInstall',
      'pluginCatalog',
      'pluginReview',
      'pluginSystem',
      'pluginLogs',
      'pluginUpdate',
    ],
  },
  mcp: {
    icon: WrenchIcon,
    items: [
      'sharedProcess',
      'mcpWorkspaces',
      'mcpLater',
      'mcpFiles',
      'mcpCatalog',
      'mcpGitlab',
      'mcpSite',
      'mcpAdd',
      'mcpCheck',
      'mcpSessions',
      'mcpDiscover',
      'mcpLogin',
      'mcpHeaders',
      'mcpEnv',
    ],
  },
  automations: {
    icon: LayersIcon,
    items: [
      'showAutomationsButton',
      'openAutomations',
      'autoCreate',
      'autoHistory',
      'autoRepeat',
      'autoZone',
      'autoGrace',
      'toolPause',
      'toolResume',
    ],
  },
  ssh: {
    icon: TerminalIcon,
    items: [
      'toolConnect',
      'sshAdd',
      'sshEdit',
      'sshState',
      'sshPort',
      'sshIdentity',
      'sshAgent',
      'sshJump',
      'sshProxy',
      'sshGss',
      'sshRuntime',
      'sshGrace',
      'sshCli',
      'sshReuse',
      'sshProxyReuse',
      'sshOnly',
      'sshAlias',
    ],
  },
  account: { icon: AgentIcon, items: ['organization'] },
  privacy: { icon: FileIcon, items: ['diagnostics', 'telemetry', 'createReport'] },
  dev: { icon: WrenchIcon, items: ['testNotices', 'devAction', 'devDelete', 'devBehind'] },
  desktop: {
    icon: MonitorIcon,
    items: [
      'showTitlebarAppName',
      'reduceVisualEffects',
      'showMenuBarIcon',
      'minimizeToTrayOnClose',
      'computerAwakeMode',
      'keepScreenOn',
      'automaticUpdateMode',
      'updateDelayDays',
      'checkAgentCliUpdates',
      'updateNow',
    ],
  },
  advanced: { icon: WrenchIcon, items: ['network', 'http1', 'proxy', 'proxyBypass'] },
  floating: {
    icon: LayersIcon,
    items: ['floatEnable', 'floatPosition', 'floatStart', 'floatingTerminalNewTabMenuLayout'],
  },
  quick: { icon: TerminalIcon, items: ['quickShell', 'quickPrompt', 'quickEnter', 'quickAdd'] },
  cleanup: {
    icon: LayersIcon,
    items: [
      'cleanup.botWorkspaces',
      'cleanup.merged',
      'cleanup.unchanged',
      'cleanup.inactive',
      'cleanup.automationRuns',
      'cleanup.orchestrationWorkers',
      'cleanup.keepWhen',
      'cleanupScope',
      'cleanupPolicy',
      'cleanupHistory',
    ],
  },
  launch: {
    icon: WrenchIcon,
    items: [
      'agentDefaultSurface',
      'nativeChatProviders',
      'defaultAgent',
      'agentEnabled',
      'agentModel',
      'agentEffort',
      'modelList',
      'model.fastMode',
      'model.thinking',
      'model.serviceTier',
      'defaultPermission',
      'agentPermission',
      'command',
      'arguments',
      'variables',
    ],
  },
  projects: {
    icon: WorktreeIcon,
    items: [
      'browserProfileId',
      'dictationTerms',
      'worktreeBaseRef',
      'worktreeBasePath',
      'symlinkPaths',
      'editorFormatter',
      'formatterPatterns',
      'gitModel',
      'gitAction',
      'commitMessage',
      'pullRequest',
      'branchName',
      'fixCommitFailure',
      'fixPushFailure',
      'fixChecks',
      'resolveConflicts',
      'resolveComments',
      'actionTemplate',
      'actionArguments',
      'sourceControlAiEnabled',
      'draft',
      'useTemplate',
      'generateDetailsOnOpen',
      'openAfterCreate',
      'displayName',
      'repoIcon',
      'badgeColor',
      'projectIntegrations',
      'ghAccount',
      'defaultJiraProject',
      'upstream',
      'syncFork',
      'visibilityRules',
      'projectHooks',
      'setupRunPolicy',
      'commandSourcePolicy',
      'hookSetup',
      'hookArchive',
      'setupAgentStartupPolicy',
      'issueSourcePreference',
      'forkSyncMode',
      'externalWorktreeVisibility',
      'agentWorktreeVisibility',
    ],
  },
  dictation: {
    icon: MicIcon,
    items: [
      'voiceMode',
      'voiceEnabled',
      'voiceTest',
      'voiceMic',
      'terminalConfirmBeforeInsert',
      'voiceSilence',
      'voiceKey',
      'voiceFill',
      'voicePersonal',
      'voiceVocabulary',
      'voiceLanguage',
      'voiceClean',
      'voicePreview',
      'voiceDeviceTerms',
    ],
  },
  hostOptions: { icon: MonitorIcon, items: [] },
  mobileAccess: { icon: PhoneIcon, items: ['showMobileButton', 'phonePairing', 'phoneDevices', 'restore'] },
  daemons: { icon: PlugIcon, items: ['pairingQr', 'connectRemote', 'thisComputer'] },
} as const
export type SettingsSection = keyof typeof pages
const groups = [
  ['app', ['general', 'desktop', 'fonts', 'notifications', 'guide', 'privacy', 'advanced', 'dev']],
  ['workspace', ['conversation', 'terminal', 'linkRouting', 'floating', 'quick', 'editor', 'review', 'shortcuts']],
  [
    'tools',
    ['plugins', 'mcp', 'profiles', 'automations', 'ssh', 'account', 'integrations', 'links', 'permissions', 'emulator'],
  ],
  [
    'connections',
    [
      'ai',
      'history',
      'providers',
      'launch',
      'projects',
      'taskFilters',
      'cleanup',
      'dictation',
      'hostOptions',
      'mobileAccess',
      'daemons',
    ],
  ],
] as const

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
  const matches = (id: SettingsSection) => {
    const title = t(`settings.${id}`)
    if (fold(title).includes(q) || fold(other(`settings.${id}`)).includes(q)) return title
    for (const key of pages[id].items) {
      if (id === 'desktop') {
        if ((key === 'computerAwakeMode' || key === 'keepScreenOn') && !window.pitter?.caffeinate) continue
        if (
          ['showMenuBarIcon', 'minimizeToTrayOnClose', 'automaticUpdateMode', 'updateDelayDays', 'updateNow'].includes(
            key,
          ) &&
          !window.pitter?.desktopOptions
        )
          continue
        if (
          (key === 'showMenuBarIcon' && window.pitter?.platform !== 'darwin') ||
          (key === 'minimizeToTrayOnClose' && window.pitter?.platform === 'darwin')
        )
          continue
      }
      if (!local && key === 'gitDefaults') continue
      if (!local && (key === 'restore' || key === 'pairingQr')) continue
      const label = t(`settings.${key}`)
      if (fold(label).includes(q) || fold(other(`settings.${key}`)).includes(q)) return label
    }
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
  const results = groups
    .map(([name, ids]) => ({
      name,
      rows: ids.flatMap((id) => {
        if (id === 'dev' && (!import.meta.env.DEV || !local)) return []
        if (
          (name === 'tools' ||
            id === 'mobileAccess' ||
            id === 'history' ||
            id === 'providers' ||
            id === 'guide' ||
            id === 'privacy' ||
            id === 'desktop' ||
            id === 'advanced' ||
            id === 'floating' ||
            id === 'quick' ||
            id === 'cleanup' ||
            id === 'launch' ||
            id === 'projects' ||
            id === 'taskFilters' ||
            id === 'dictation' ||
            id === 'hostOptions') &&
          !local
        )
          return []
        const match = matches(id)
        const entries: { id: SettingsSection; match: string; target?: string }[] = match ? [{ id, match }] : []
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
        if (q && (id === 'mobileAccess' || id === 'emulator')) {
          for (const key of pages[id].items) {
            const label = t(`settings.${key}`)
            if (
              fold(
                label + other(`settings.${key}`) + (key === 'phonePairing' ? 'Tailscale Cloudflare QR' : ''),
              ).includes(q)
            ) {
              if (entries[0]?.match === label) entries.shift()
              entries.push({ id, match: label, target: key })
            }
          }
        }
        if (q && (id === 'plugins' || id === 'dictation')) {
          const direct =
            id === 'plugins' ? (['pluginDev'] as const) : (['voiceTest', 'terminalConfirmBeforeInsert'] as const)
          for (const key of direct) {
            const label = t(`settings.${key}`)
            const alias = key === 'pluginDev' ? 'devPluginPaths plugins.devLoad plugins.devUnload' : key
            if (fold(label + other(`settings.${key}`) + alias).includes(q)) {
              if (entries[0]?.match === label) entries.shift()
              entries.push({ id, match: label, target: key })
            }
          }
        }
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
      <label className="settings-search">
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
