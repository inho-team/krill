import { sendKeys } from '../agent/send-shortcut.js'
import { MenuEditor } from './MenuEditor.js'
import { RemotePanel, RestorePicker } from '../chrome/RemotePanel.js'
import { ShortcutEditor } from './ShortcutEditor.js'
import {
  ACCENTS,
  DEFAULT_SETTINGS,
  SKIN_COLORS,
  type HostSummary,
  type PitterSettings,
  type RemoteStatus,
} from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n, type Lang } from '../i18n/index.js'
import { useCoarsePointer } from '../mobile/layout.js'
import { SkinPicker } from './SkinPicker.js'
import { UsageCard } from './UsageBars.js'
import { usePitterSettings } from './SettingsProvider.js'
import { card, select, Row, Segment, type Props } from './SettingsControls.js'
export function General({ local, lang, onLang, client }: Props) {
  const { t } = useI18n()
  const dot = useCoarsePointer() ? 32 : 22
  const { settings, light, patch } = usePitterSettings()
  const { keys, alternate, breakLine } = chatKeys(settings)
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
        <SkinPicker />
        <Row title={t('settings.accent')} desc={t('settings.accentDesc')}>
          {(['skin', ...ACCENTS] as const).map((c) => (
            <button
              key={c}
              aria-label={c === 'skin' ? t('settings.accentSkin') : `Accent ${c}`}
              title={c === 'skin' ? t('settings.accentSkin') : c}
              aria-pressed={settings.accent === c}
              onClick={() => void patch({ accent: c })}
              style={{
                width: dot,
                height: dot,
                // 손가락 크기 규칙(44px)이 세로로만 늘리지 않게 한다.
                minHeight: dot,
                borderRadius: dot / 2,
                marginRight: c === 'skin' ? 8 : 0,
                background: c === 'skin' ? SKIN_COLORS[settings.skin][light ? 'light' : 'dark'].accentFill : c,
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
        <Row title={t('settings.chatSendShortcut')} desc={t('settings.breakLine') + ' · ' + breakLine}>
          <Segment
            value={settings.chatSendShortcut}
            options={(['enter', 'mod-enter', 'shift-enter'] as const).map((value) => ({ value, label: keys[value] }))}
            onPick={(chatSendShortcut) => void patch({ chatSendShortcut })}
          />
        </Row>
        <Row
          title={t('settings.chatQueueFollowUps')}
          desc={t(settings.chatQueueFollowUps ? 'settings.sendNowHint' : 'settings.queueHint', { key: alternate })}
          last
        >
          <input
            type="checkbox"
            aria-label={t('settings.chatQueueFollowUps')}
            style={{ accentColor: 'var(--accent)' }}
            checked={settings.chatQueueFollowUps}
            onChange={(e) => void patch({ chatQueueFollowUps: e.target.checked })}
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

function chatKeys({ chatSendShortcut: shortcut }: PitterSettings) {
  const keys = sendKeys()
  return {
    keys,
    alternate: shortcut === 'mod-enter' ? keys.alternate : keys['mod-enter'],
    // Shift+Enter로 보내도록 바꾸면 줄바꿈은 Enter가 맡는다.
    breakLine: shortcut === 'shift-enter' ? keys.enter : keys['shift-enter'],
  }
}

export function Shortcuts({ local }: { local: boolean }) {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const { keys: send, breakLine } = chatKeys(settings)
  const shortcuts = [
    ['chatSendShortcut', send[settings.chatSendShortcut]],
    ['breakLine', breakLine],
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

export function MobileAccess({ client }: Pick<Props, 'client'>) {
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

export function ConnectedAI({ hosts }: { hosts: HostSummary[] }) {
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

export function Notifications() {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const keys = ['needsYou', 'workDone', 'inbox', 'pushPr', 'bell', 'dnd'] as const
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
