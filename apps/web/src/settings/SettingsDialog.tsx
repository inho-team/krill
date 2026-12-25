import { MenuEditor } from './MenuEditor.js'
import { UsageHistory } from './UsageHistory.js'
import { AutomationShortcut } from './AutomationPanel.js'
import { ChatPermissionsPanel } from './ChatPermissionsPanel.js'
import { EmulatorPanel } from './EmulatorPanel.js'
import { RemotePanel, RestorePicker } from '../chrome/RemotePanel.js'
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
import { ShortcutEditor } from './ShortcutEditor.js'
import { Dictation } from './Dictation.js'
import { TerminalShellPanel } from './TerminalShellPanel.js'
import { HostOptions, DevicePicker } from './HostOptions.js'
import { GitDefaultsPanel } from './GitDefaultsPanel.js'
import { PreferencePanel } from './PreferencePanel.js'
import {
  DEFAULT_SETTINGS,
  defaultWordSeparator,
  ACCENTS,
  type HostSummary,
  type PitterSettings,
  type RemoteStatus,
} from '@pitter/protocol'
import { useEscape } from '../theme/useEscape.js'
import { useEffect, useState, useRef, type ReactNode } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n, type Lang } from '../i18n/index.js'
import { useCoarsePointer } from '../mobile/layout.js'
import { CloseIcon } from '../theme/icons.js'
import { UsageCard } from './UsageBars.js'
import { DaemonsPanel } from './DaemonsPanel.js'
import { usePitterSettings } from './SettingsProvider.js'
import { SettingsNav, type SettingsSection } from './SettingsNav.js'
import { FONTS, terminalFontOf } from './appearance.js'
export type { SettingsSection } from './SettingsNav.js'

type Props = {
  floating?: ReactNode
  section: SettingsSection
  onSection(s: SettingsSection): void
  onClose(): void
  /** 맥 창(true) 또는 등록한 폰(false). 폰은 잠금을 풀어야 기기와 접속을 관리한다. */
  local: boolean
  version: string
  hosts: HostSummary[]
  lang: Lang
  onLang(l: Lang): void
  client: Pick<
    PitterClient,
    | 'settings'
    | 'remote'
    | 'adminLock'
    | 'devices'
    | 'daemon'
    | 'cliDevices'
    | 'unlock'
    | 'computer'
    | 'speech'
    | 'worktrees'
  >
  onPairing(): void
  onConnectRemote(): void
}

const card = {
  borderRadius: 12,
  border: '1px solid var(--line)',
  background: 'var(--surface)',
} as const
const select = {
  height: 32,
  borderRadius: 6,
  border: '1px solid var(--line2)',
  background: 'var(--bg)',
  color: 'var(--text)',
  padding: '0 8px',
  fontSize: 12.5,
} as const

/** 설정 대화상자(4.9절): 왼쪽 메뉴 220 + 오른쪽 섹션. */
export function SettingsDialog(props: Props) {
  const { t } = useI18n()
  const touch = useCoarsePointer()
  const { section, onSection, onClose, version, hosts } = props
  const [deviceId, selectDevice] = useState(() => hosts.find((h) => h.state === 'connected')?.id)
  const connected = hosts.some((h) => h.state === 'connected')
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
  return (
    <div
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
            {section === 'floating' && props.floating}
            {section === 'privacy' && props.local && <Privacy hosts={hosts} version={version} />}
            {import.meta.env.DEV && section === 'dev' && props.local && <DevTools />}
            {section === 'desktop' && props.local && <DesktopPanel />}
            {section === 'advanced' && <Advanced />}
            {section === 'mobileAccess' && props.local && <MobileAccess client={props.client} />}
            {section === 'general' && <General {...props} />}
            {section === 'terminal' && <TerminalSettings />}
            {(section === 'general' ||
              section === 'linkRouting' ||
              section === 'editor' ||
              section === 'conversation' ||
              section === 'review' ||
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
                    if (section === 'taskFilters')
                      return <TaskFilters key={id} id={id} client={props.client.settings} />
                    const page = ToolPage.safeParse(section)
                    if (section === 'emulator') return <EmulatorPanel key={id} id={id} client={props.client} />
                    if (page.success)
                      return (
                        <DeviceTools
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
                        <LaunchOptions
                          key={id}
                          initialAgent={destination?.agent}
                          id={id}
                          client={props.client.settings}
                        />
                      )
                    if (section === 'projects')
                      return (
                        <Projects worktrees={props.client.worktrees} key={id} id={id} client={props.client.settings} />
                      )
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
            {section === 'daemons' && <DaemonsPanel {...props} />}
            {section === 'notifications' && <Notifications />}
          </div>
        </section>
      </div>
    </div>
  )
}

function Row({ title, desc, children, last }: { title: string; desc?: string; children: ReactNode; last?: boolean }) {
  return (
    <div
      className="settings-row"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 16,
        padding: '14px 16px',
        borderBottom: last ? 'none' : '1px solid var(--line)',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
        <span style={{ fontSize: 13.5, fontWeight: 500 }}>{title}</span>
        {desc && <span style={{ fontSize: 12, color: 'var(--muted)' }}>{desc}</span>}
      </div>
      <div style={{ marginLeft: 'auto', flex: 'none', display: 'flex', alignItems: 'center', gap: 8 }}>{children}</div>
    </div>
  )
}

/** 세그먼트 버튼 묶음(4.9절 Theme). */
export function Segment<T extends string>({
  value,
  options,
  onPick,
  big,
}: {
  value: T
  options: { value: T; label: string }[]
  onPick(v: T): void
  big?: boolean
}) {
  return (
    <div
      style={{
        display: 'flex',
        padding: 3,
        borderRadius: big ? 9 : 8,
        background: 'var(--bg)',
        border: '1px solid var(--line2)',
      }}
    >
      {options.map((o) => (
        <button
          key={o.value}
          aria-pressed={o.value === value}
          onClick={() => onPick(o.value)}
          style={{
            height: big ? 32 : 28,
            padding: big ? '0 14px' : '0 12px',
            borderRadius: big ? 7 : 6,
            fontSize: big ? 13 : 12,
            background: o.value === value ? 'var(--active)' : 'transparent',
            color: o.value === value ? 'var(--text)' : 'var(--text4)',
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function General({ local, lang, onLang, client }: Props) {
  const { t } = useI18n()
  const dot = useCoarsePointer() ? 32 : 22
  const { settings, patch } = usePitterSettings()
  return (
    <>
      <h3 className="settings-caption">{t('settings.display')}</h3>
      <div style={card}>
        <Row title={t('settings.theme')} desc={t('settings.themeDesc')}>
          <Segment
            value={settings.theme}
            options={(['dark', 'light', 'system'] as const).map((v) => ({ value: v, label: t(`settings.theme.${v}`) }))}
            onPick={(theme) => void patch({ theme })}
          />
        </Row>
        <Row title={t('settings.accent')}>
          {ACCENTS.map((c) => (
            <button
              key={c}
              aria-label={`Accent ${c}`}
              aria-pressed={settings.accent === c}
              onClick={() => void patch({ accent: c })}
              style={{
                width: dot,
                height: dot,
                // 손가락 크기 규칙(44px)이 세로로만 늘리지 않게 한다.
                minHeight: dot,
                borderRadius: dot / 2,
                background: c,
                outline: settings.accent === c ? '2px solid var(--text)' : 'none',
                outlineOffset: 2,
              }}
            />
          ))}
        </Row>
        <Row title={t('settings.language')} last>
          <select
            aria-label={t('settings.language')}
            value={lang}
            onChange={(e) => onLang(e.target.value as Lang)}
            style={select}
          >
            <option value="en">English</option>
            <option value="ko">한국어</option>
          </select>
        </Row>
      </div>
      <div style={{ ...card, marginTop: 12 }}>
        <Row title={t('settings.leftSidebarAppearanceMode')}>
          <select
            aria-label={t('settings.leftSidebarAppearanceMode')}
            style={select}
            value={settings.leftSidebarAppearanceMode}
            onChange={(e) =>
              void patch({ leftSidebarAppearanceMode: e.target.value as PitterSettings['leftSidebarAppearanceMode'] })
            }
          >
            <option value="default">{t('settings.sidebarDefault')}</option>
            <option value="tinted">{t('settings.sidebarTinted')}</option>
            <option value="match-terminal">{t('settings.sidebarTerminal')}</option>
          </select>
        </Row>
        {settings.leftSidebarAppearanceMode === 'tinted' && (
          <>
            <Row title={t('settings.leftSidebarTintColor')}>
              <input
                type="color"
                aria-label={t('settings.leftSidebarTintColor')}
                value={settings.leftSidebarTintColor}
                onChange={(e) => void patch({ leftSidebarTintColor: e.target.value })}
              />
              <button
                title={t('settings.sidebarReset')}
                aria-label={t('settings.sidebarReset')}
                onClick={() =>
                  void patch({
                    leftSidebarTintColor: DEFAULT_SETTINGS.leftSidebarTintColor,
                    leftSidebarTintOpacity: DEFAULT_SETTINGS.leftSidebarTintOpacity,
                  })
                }
              >
                ↺
              </button>
            </Row>
            <Row title={t('settings.leftSidebarTintOpacity')}>
              <input
                type="range"
                style={{ width: 'min(25vw, 140px)', accentColor: 'var(--accent)' }}
                aria-label={t('settings.leftSidebarTintOpacity')}
                min="0"
                max="35"
                step="1"
                value={Math.round(settings.leftSidebarTintOpacity * 100)}
                onChange={(e) => void patch({ leftSidebarTintOpacity: e.target.valueAsNumber / 100 })}
              />
              <span style={{ minWidth: 34 }}>{Math.round(settings.leftSidebarTintOpacity * 100)}%</span>
            </Row>
          </>
        )}
        <Row title={t('settings.appRailAutoHide')} desc={t('settings.railHint')}>
          <input
            type="checkbox"
            aria-label={t('settings.appRailAutoHide')}
            style={{ accentColor: 'var(--accent)' }}
            checked={settings.appRailAutoHide}
            onChange={(e) => void patch({ appRailAutoHide: e.target.checked })}
          />
        </Row>
        <Row title={t('settings.ctrlTabOrderMode')} desc={t('settings.ctrlTabHint')} last>
          <select
            aria-label={t('settings.ctrlTabOrderMode')}
            style={select}
            value={settings.ctrlTabOrderMode}
            onChange={(e) => void patch({ ctrlTabOrderMode: e.target.value === 'sequential' ? 'sequential' : 'mru' })}
          >
            <option value="mru">{t('settings.mru')}</option>
            <option value="sequential">{t('settings.sequential')}</option>
          </select>
        </Row>
      </div>
      <MenuEditor layout={settings.newTabMenuLayout} save={(newTabMenuLayout) => void patch({ newTabMenuLayout })} />
      <h3 className="settings-caption">{t('settings.chat')}</h3>
      <div style={card}>
        <Row title={t('settings.sendKey')} desc={t('settings.newline')} last>
          <Segment
            value={settings.sendKey}
            options={[
              { value: 'enter', label: 'Enter' },
              { value: 'modEnter', label: modEnter() },
            ]}
            onPick={(sendKey) => void patch({ sendKey })}
          />
        </Row>
      </div>
      {local && (
        <>
          <h3 className="settings-caption">{t('mobile.admin.remote')}</h3>
          <div style={card}>
            <RestoreRow remote={client.remote} />
          </div>
        </>
      )}
      <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('settings.shared')}</span>
    </>
  )
}

const modifier = () => (navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl')
const modEnter = () => modifier() + ' + Enter'

function Shortcuts({ local }: { local: boolean }) {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const shortcuts = [
    ['sendKey', settings.sendKey === 'enter' ? 'Enter' : modEnter()],
    ['breakLine', 'Shift + Enter'],
    ['search', modifier() + ' + F'],
    ['closeDialog', 'Esc'],
  ] as const
  return (
    <>
      <div style={card} data-setting="terminalShortcutPolicy">
        <Row last title={t('settings.terminalShortcutPolicy')} desc={t('settings.shortcutPolicyHint')}>
          <select
            style={select}
            aria-label={t('settings.terminalShortcutPolicy')}
            value={settings.terminalShortcutPolicy}
            onChange={(e) =>
              void patch({
                terminalShortcutPolicy: e.target.value === 'terminal-first' ? 'terminal-first' : 'pitter-first',
              })
            }
          >
            <option value="pitter-first">{t('settings.pitterFirst')}</option>
            <option value="terminal-first">{t('settings.terminalFirst')}</option>
          </select>
        </Row>
      </div>
      <ShortcutEditor local={local} />
      <div style={card}>
        {shortcuts.map(([key, keys], index) => (
          <Row key={key} title={t(`settings.${key}`)} last={index === shortcuts.length - 1}>
            <kbd>{keys}</kbd>
          </Row>
        ))}
      </div>
    </>
  )
}

const historyPresets = [1000, 5000, 10000, 20000, 25000, 50000]
function HistorySettings({ rows }: { rows: number }) {
  const { t } = useI18n()
  const { patch } = usePitterSettings()
  const [custom, choose] = useState(!historyPresets.includes(rows))
  const [draft, edit] = useState(String(rows))
  const n = Number(draft)
  return (
    <>
      <Row title={t('settings.scrollback')} desc={t('settings.scrollHint')} last={!custom}>
        <select
          aria-label={t('settings.scrollback')}
          style={select}
          value={custom ? 'custom' : rows}
          onChange={(e) => {
            const value = e.target.value
            choose(value === 'custom')
            if (value !== 'custom') void patch({ scrollback: Number(value) })
          }}
        >
          {historyPresets.map((n) => (
            <option key={n} value={n}>
              {t('settings.lines', { n: n.toLocaleString('en-US') })}
            </option>
          ))}
          <option value="custom">{t('settings.customRows')}</option>
        </select>
      </Row>
      {custom && (
        <form
          className="project-field history-count"
          onSubmit={(e) => {
            e.preventDefault()
            void patch({ scrollback: n })
          }}
        >
          <label>
            <span>{t('settings.historyRows')}</span>
            <input
              type="number"
              value={draft}
              min={1000}
              max={50000}
              required
              step={1}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          <button disabled={n === rows || !Number.isInteger(n) || n < 1000 || n > 50000}>{t('file.save')}</button>
        </form>
      )}
    </>
  )
}
function WordSeparators({ value }: { value: string }) {
  const { t } = useI18n()
  const { patch } = usePitterSettings()
  const [draft, edit] = useState(value)
  const next = draft || defaultWordSeparator
  return (
    <form
      data-setting="terminalWordSeparator"
      className="project-field"
      onSubmit={(e) => {
        e.preventDefault()
        void patch({ terminalWordSeparator: next })
      }}
    >
      <label>
        <span>
          {t('settings.terminalWordSeparator')}
          <small>{t('settings.separatorHint')}</small>
        </span>
        <input
          className="mono"
          aria-label={t('settings.terminalWordSeparator')}
          value={draft}
          maxLength={256}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      <button disabled={next === value}>{t('file.save')}</button>
      <button
        type="button"
        disabled={value === defaultWordSeparator && draft === value}
        onClick={() => {
          edit(defaultWordSeparator)
          void patch({ terminalWordSeparator: defaultWordSeparator })
        }}
      >
        {t('settings.default')}
      </button>
    </form>
  )
}
function TerminalSettings() {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  return (
    <>
      <div
        className="settings-preview"
        role="img"
        aria-label={t('settings.preview')}
        style={{
          ...terminalFontOf(settings),
          fontWeight: settings.terminalFontWeight,
          lineHeight: settings.terminalLineHeight,
          flex: 'none',
        }}
      >
        <span style={{ color: 'var(--green)' }}>pitter</span> git status --short
        <br />
        <span style={{ color: 'var(--accent)' }}> M</span> src/main.ts
        <br />
        <span style={{ color: 'var(--green)' }}>pitter</span>{' '}
        <i data-shape={settings.cursorStyle} data-blink={settings.cursorBlink} />
      </div>
      <div style={card}>
        <Row
          title={t('settings.terminalFont')}
          {...(settings.terminalFont === 'd2coding' ? { desc: t('settings.d2codingNote') } : {})}
        >
          <select
            aria-label={t('settings.terminalFont')}
            value={`${settings.terminalFont}:${settings.terminalSize}`}
            onChange={(e) => {
              const [font, size] = e.target.value.split(':')
              void patch({
                terminalFont: font as PitterSettings['terminalFont'],
                terminalSize: Number(size) as PitterSettings['terminalSize'],
              })
            }}
            style={select}
          >
            {FONTS.flatMap((f) =>
              Array.from({ length: 25 }, (_, i) => 8 + i).map((size) => (
                <option key={`${f.font}:${size}`} value={`${f.font}:${size}`}>
                  {`${f.label} · ${size}`}
                </option>
              )),
            )}
          </select>
        </Row>
        <Row title={t('settings.cursorStyle')}>
          <Segment
            value={settings.cursorStyle}
            options={(['block', 'bar', 'underline'] as const).map((value) => ({
              value,
              label: t(`settings.${value}`),
            }))}
            onPick={(cursorStyle) => void patch({ cursorStyle })}
          />
        </Row>
        <Row title={t('settings.cursorBlink')}>
          <input
            type="checkbox"
            aria-label={t('settings.cursorBlink')}
            checked={settings.cursorBlink}
            onChange={(e) => void patch({ cursorBlink: e.target.checked })}
          />
        </Row>
        <HistorySettings key={settings.scrollback} rows={settings.scrollback} />
      </div>
      <div className="prefs-list terminal-words">
        <WordSeparators key={settings.terminalWordSeparator} value={settings.terminalWordSeparator} />
      </div>
    </>
  )
}

function MobileAccess({ client }: Pick<Props, 'client'>) {
  const { settings, patch } = usePitterSettings()
  const { t } = useI18n()
  return (
    <>
      <div className="prefs-list" data-setting="showMobileButton">
        <label>
          <span>{t('settings.showMobileButton')}</span>
          <input
            type="checkbox"
            checked={settings.showMobileButton}
            onChange={(e) => void patch({ showMobileButton: e.target.checked })}
          />
        </label>
      </div>
      <RemotePanel client={client} local settingsPage />
    </>
  )
}

/** 폰 크기 세션 복원(원격 설정 restoreMinutes·keepPhoneSize를 그대로 쓴다). */
function RestoreRow({ remote }: { remote: PitterClient['remote'] }) {
  const { t } = useI18n()
  const [status, setStatus] = useState<RemoteStatus>()
  useEffect(() => {
    let live = true
    remote.status().then(
      (s) => live && setStatus(s),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [remote])
  const [error, fail] = useState(false)
  const [saving, save] = useState(false)
  return (
    <Row title={t('settings.restore')} desc={t('settings.restoreDesc')} last>
      {error && <span role="alert">{t('remote.saveError')}</span>}
      <RestorePicker
        status={status}
        busy={saving}
        patch={(p) => {
          save(true)
          fail(false)
          void remote
            .patch(p)
            .then(setStatus, () => fail(true))
            .finally(() => save(false))
        }}
      />
    </Row>
  )
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, cursor: 'pointer' }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}

function ConnectedAI({ hosts }: { hosts: HostSummary[] }) {
  const { t } = useI18n()
  const { usage, settings, patch } = usePitterSettings()
  const live = hosts.filter((h) => h.state === 'connected')
  return (
    <>
      {live.map((h) => {
        const u = usage[h.id]
        return (
          <section key={h.id} aria-label={h.name} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {live.length > 1 && (
              <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.06em', color: 'var(--muted)' }}>
                {h.name}
              </span>
            )}
            {u === undefined && <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>{t('usage.loading')}</span>}
            {u instanceof Error && (
              <div style={{ ...card, padding: 16, fontSize: 12.5, color: 'var(--redtext)' }}>{u.message}</div>
            )}
            {u && !(u instanceof Error) && u.engines.length === 0 && (
              <div style={{ ...card, padding: 16, fontSize: 12.5, color: 'var(--muted)' }}>{t('usage.none')}</div>
            )}
            {u && !(u instanceof Error) && u.engines.map((e) => <UsageCard key={e.engine} e={e} />)}
          </section>
        )
      })}
      <div
        style={{
          padding: '14px 16px',
          borderRadius: 12,
          border: '1px solid var(--line)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <Check
          label={t('settings.alert80')}
          checked={settings.usage.alert80}
          onChange={(v) => void patch({ usage: { alert80: v } })}
        />
        <Check
          label={t('settings.handoff')}
          checked={settings.usage.handoff}
          onChange={(v) => void patch({ usage: { handoff: v } })}
        />
        <Check
          label={t('settings.stopAt50')}
          checked={settings.usage.stopAt50}
          onChange={(v) => void patch({ usage: { stopAt50: v } })}
        />
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('settings.usageNote')}</span>
      </div>
      <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('usage.loginHint')}</span>
    </>
  )
}

function Notifications() {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const keys = ['needsYou', 'workDone', 'inbox', 'pushPr', 'dnd'] as const
  return (
    <div style={{ ...card, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      {keys.map((k) => (
        <Check
          key={k}
          label={t(`settings.notify.${k}`)}
          checked={settings.notify[k]}
          onChange={(v) => void patch({ notify: { [k]: v } })}
        />
      ))}
      <span style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }}>{t('settings.notify.where')}</span>
    </div>
  )
}
