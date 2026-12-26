import type { ReviewPlugin } from './plugin-suggestions.js'
import { UsageHistory } from './UsageHistory.js'
import { AutomationShortcut } from './AutomationPanel.js'
import { ChatPermissionsPanel } from './ChatPermissionsPanel.js'
import { EmulatorPanel } from './EmulatorPanel.js'
import { DesktopPanel } from './DesktopPanel.js'
import { TaskFilters } from './TaskFilters.js'
import { Privacy } from './Privacy.js'
import { DevTools } from './DevTools.js'
import { Advanced } from './Advanced.js'
import { ToolPage } from '@pitter/protocol'
import { FontPanel } from './FontPanel.js'
import { SetupGuide } from './SetupGuide.js'
import { DeviceTools } from './DeviceTools.js'
import { QuickCommands } from './QuickCommands.js'
import { Cleanup } from './Cleanup.js'
import { LaunchOptions } from './LaunchOptions.js'
import { Projects } from './Projects.js'
import { Dictation } from './Dictation.js'
import { TerminalShellPanel } from './TerminalShellPanel.js'
import { HostOptions, DevicePicker } from './HostOptions.js'
import { GitDefaultsPanel } from './GitDefaultsPanel.js'
import { PreferencePanel } from './PreferencePanel.js'
import { ClosePrompts } from './ClosePrompts.js'
import type { PitterStore } from '../api/store.js'
import { QuickSettings } from './QuickSettings.js'
import { useReturnFocus } from '../knowledge/use-focus.js'
import { useEscape } from '../theme/useEscape.js'
import { useEffect, useState, useRef } from 'react'
import { useI18n } from '../i18n/index.js'
import { useCoarsePointer } from '../mobile/layout.js'
import { CloseIcon } from '../theme/icons.js'
import { DaemonsPanel } from './DaemonsPanel.js'
import { SettingsNav } from './SettingsNav.js'
import type { Props } from './SettingsControls.js'
import { General, Shortcuts, MobileAccess, ConnectedAI, Notifications } from './GeneralSettings.js'
import { TerminalSettings } from './TerminalSettings.js'
export { Segment } from './SettingsControls.js'
export type { SettingsSection } from './SettingsNav.js'

/** 설정 대화상자(4.9절): 왼쪽 메뉴 220 + 오른쪽 섹션. */
export function SettingsDialog(props: Props & { store?: PitterStore; pluginReview?: ReviewPlugin | undefined }) {
  const { t } = useI18n()
  const touch = useCoarsePointer()
  const { section, onSection, onClose, version, hosts } = props
  const [deviceId, selectDevice] = useState(
    () => props.pluginReview?.host ?? hosts.find((h) => h.state === 'connected')?.id,
  )
  const connected = hosts.some((h) => h.daemon?.state === 'connected')
  const root = useRef<HTMLDivElement>(null)
  useReturnFocus(root)
  const content = useRef<HTMLDivElement>(null)
  const [destination, setDestination] = useState<{ name: string; agent?: string }>()
  useEffect(() => {
    const panel = content.current
    if (!panel || !destination) return
    function focus() {
      const row = panel?.querySelector<HTMLElement>(`[data-setting="${destination?.name}"]`)
      if (!row) return false
      const details = row.closest('details')
      if (details) details.open = true
      row.scrollIntoView?.({ block: 'center' })
      const control = row.querySelector<HTMLElement>('input:enabled,select:enabled,button:enabled') ?? row
      if (control === row) control.tabIndex = -1
      control.focus({ preventScroll: true })
      return true
    }
    if (focus()) return
    // 기기 설정은 서버가 응답한 다음에 생긴다.
    const observer = new MutationObserver(() => {
      if (focus()) observer.disconnect()
    })
    observer.observe(panel, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [destination, section])
  useEscape(onClose)
  function applicationPages() {
    return (
      <>
        {' '}
        {section === 'floating' && props.floating}
        {section === 'privacy' && props.local && <Privacy hosts={hosts} version={version} />}
        {import.meta.env.DEV && section === 'dev' && props.local && <DevTools />}
        {section === 'desktop' && props.local && <DesktopPanel />}
        {section === 'advanced' && <Advanced />}
        {section === 'mobileAccess' && props.local && <MobileAccess client={props.client} />}
        {section === 'general' && <General {...props} />}
        {section === 'terminal' && <TerminalSettings />}
      </>
    )
  }
  function workspacePages() {
    return (
      <>
        {' '}
        {(section === 'general' ||
          section === 'linkRouting' ||
          section === 'editor' ||
          section === 'conversation' ||
          section === 'review' ||
          section === 'emulator' ||
          section === 'terminal') && <PreferencePanel page={section} local={props.local} />}
        {section === 'conversation' && props.local && (
          <section className="prefs-group" data-setting="chatPermissions" style={{ display: 'grid', gap: 12 }}>
            <h3 className="settings-caption">{t('settings.chatPermissions')}</h3>
            <DevicePicker
              hosts={hosts}
              id={deviceId}
              setSelected={selectDevice}
              scope={t('settings.chatPermissionScope')}
            >
              {(id) => (
                <ChatPermissionsPanel
                  key={id}
                  client={props.client.settings}
                  id={id}
                  device={hosts.find((h) => h.id === id)?.name ?? id}
                  open={(agent) => {
                    setDestination({ name: 'agentPermission', agent })
                    onSection('launch')
                  }}
                />
              )}
            </DevicePicker>
          </section>
        )}
        {section === 'terminal' && props.local && (
          <section
            className="prefs-group quick-editor"
            data-setting="terminalShell"
            style={{ display: 'grid', gap: 12 }}
          >
            <h3 className="settings-caption">{t('settings.terminalShell')}</h3>
            <DevicePicker hosts={hosts} id={deviceId} setSelected={selectDevice} scope={t('settings.shellScope')}>
              {(id) => <TerminalShellPanel key={id} id={id} client={props.client.settings} />}
            </DevicePicker>
          </section>
        )}
      </>
    )
  }
  function devicePages() {
    return (
      <>
        {' '}
        {section === 'launch' && props.local && <PreferencePanel page="launch" />}
        {section === 'automations' && props.local && <AutomationShortcut />}
        {section === 'fonts' && <FontPanel />}
        {section === 'shortcuts' && <Shortcuts key={destination?.name} local={props.local} />}
        {section === 'ai' && <ConnectedAI hosts={hosts} />}
        {props.local &&
          [
            ...ToolPage.options,
            'review',
            'taskFilters',
            'guide',
            'quick',
            'cleanup',
            'launch',
            'projects',
            'history',
            'dictation',
            'hostOptions',
          ].includes(section) && (
            <DevicePicker
              hosts={hosts}
              id={deviceId}
              setSelected={selectDevice}
              scope={
                section === 'history'
                  ? t('settings.historyHint')
                  : section === 'emulator'
                    ? t('settings.emulatorScope')
                    : section === 'launch'
                      ? t('settings.launchScope')
                      : section === 'dictation'
                        ? t('settings.voiceScope')
                        : section === 'plugins'
                          ? t('settings.pluginScope')
                          : undefined
              }
            >
              {(id) => {
                if (section === 'guide')
                  return (
                    <SetupGuide
                      key={id}
                      id={id}
                      client={props.client.settings}
                      open={(s) => {
                        setDestination(undefined)
                        onSection(s)
                      }}
                    />
                  )
                if (section === 'review')
                  return (
                    <GitDefaultsPanel
                      key={id}
                      id={id}
                      client={props.client.settings}
                      open={() => {
                        setDestination(undefined)
                        onSection('projects')
                      }}
                    />
                  )
                if (section === 'taskFilters') return <TaskFilters key={id} id={id} client={props.client.settings} />
                const page = ToolPage.safeParse(section)
                if (section === 'emulator') return <EmulatorPanel key={id} id={id} client={props.client} />
                if (page.success)
                  return (
                    <DeviceTools
                      pluginReview={props.pluginReview}
                      localHost={hosts.some((h) => h.id === id && h.isLocal)}
                      key={id + section}
                      page={page.data}
                      id={id}
                      client={props.client.settings}
                    />
                  )
                if (section === 'quick') return <QuickCommands key={id} id={id} client={props.client.settings} />
                if (section === 'cleanup') return <Cleanup key={id} id={id} client={props.client.settings} />
                if (section === 'launch')
                  return (
                    <LaunchOptions key={id} initialAgent={destination?.agent} id={id} client={props.client.settings} />
                  )
                if (section === 'projects')
                  return <Projects worktrees={props.client.worktrees} key={id} id={id} client={props.client.settings} />
                if (section === 'history') return <UsageHistory key={id} id={id} client={props.client.settings} />
                if (section === 'dictation')
                  return (
                    <Dictation
                      client={props.client.settings}
                      key={id + props.lang}
                      id={id}
                      speech={props.client.speech}
                    />
                  )
                return <HostOptions key={id} id={id} client={props.client.settings} />
              }}
            </DevicePicker>
          )}
      </>
    )
  }
  return (
    <div
      ref={root}
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 45,
        background: 'rgba(0,0,0,.5)',
        padding: 32,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        role="dialog"
        data-touch={touch || undefined}
        aria-modal="true"
        aria-label={t('settings.title')}
        style={{
          width: '100%',
          maxWidth: 1040,
          height: '100%',
          maxHeight: 760,
          display: 'flex',
          overflow: 'hidden',
          borderRadius: 14,
          background: 'var(--panel)',
          border: '1px solid var(--line3)',
          boxShadow: '0 24px 60px rgba(0,0,0,.45)',
        }}
      >
        <nav
          className="settings-sidebar"
          style={{
            width: 220,
            flex: 'none',
            borderRight: '1px solid var(--line)',
            padding: '18px 10px',
            background: 'var(--settings-side, var(--bg))',
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px 14px' }}>
            <span style={{ fontSize: 16, fontWeight: 600 }}>{t('settings.title')}</span>
          </div>
          <SettingsNav
            section={section}
            onSection={(id, target) => {
              setDestination(target ? { name: target } : undefined)
              onSection(id)
            }}
            local={props.local}
          />
          <span
            className="mono"
            style={{
              marginTop: 'auto',
              whiteSpace: 'pre-line',
              lineHeight: 1.65,
              padding: '0 12px',
              fontSize: 11,
              color: 'var(--muted)',
            }}
          >
            {t('settings.footer', {
              version,
              state: t(connected ? 'settings.daemonConnected' : 'settings.daemonOffline'),
            })}
          </span>
        </nav>
        <section style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: '16px 24px',
              borderBottom: '1px solid var(--line)',
            }}
          >
            <span style={{ fontSize: 17, fontWeight: 600 }}>{t(`settings.${section}`)}</span>
            <button
              aria-label={t('add.close')}
              onClick={onClose}
              style={{
                marginLeft: 'auto',
                width: touch ? 44 : 32,
                height: 32,
                borderRadius: 8,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--muted)',
              }}
            >
              <CloseIcon size={14} stroke={2.4} />
            </button>
          </div>
          <div
            key={section}
            ref={content}
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '20px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            {section === 'general' && props.local && <ClosePrompts />}
            {section === 'quick' && props.local && props.store && <QuickSettings store={props.store} hosts={hosts} />}
            {applicationPages()}
            {workspacePages()}
            {devicePages()}
            {section === 'daemons' && <DaemonsPanel {...props} />}
            {section === 'notifications' && <Notifications />}
          </div>
        </section>
      </div>
    </div>
  )
}
