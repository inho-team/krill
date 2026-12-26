import { sendKeys } from '../agent/send-shortcut.js'
import type { HostSummary, PitterSettings } from '@pitter/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { useI18n, type Lang } from '../i18n/index.js'
import { PreferencePanel } from '../settings/PreferencePanel.js'
import type { PreferencePage } from '../settings/preference-groups.js'
import './mobile-settings.css'
import { MenuEditor } from '../settings/MenuEditor.js'
import { FontPanel } from '../settings/FontPanel.js'
import { Segment } from '../settings/SettingsDialog.js'
import { ScreenSwitch } from '../settings/ScreenSwitch.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { EngineHead, UsageBar } from '../settings/UsageBars.js'
import { BackIcon } from '../theme/icons.js'
import type { AdminKind } from './AdminScreen.js'
import { IconButton } from './parts.js'
import { disablePush, enablePush, pushState, type PushApi, type PushEnv, type PushState } from '../pwa/push.js'

type PushControl = { env: PushEnv; api: PushApi & { test(): Promise<void> } }

type Props = {
  hosts: HostSummary[]
  lang: Lang
  onLang(l: Lang): void
  onBack(): void
  note?: string
  /** Only on a phone (device): turns web push on or off and tests it. */
  push?: PushControl
  onError?: (e: unknown) => void
  /** Opens the device management and phone access screens. */
  onAdmin?(kind: AdminKind): void
}

const card = {
  borderRadius: 14,
  border: '1px solid var(--line)',
  background: 'var(--surface)',
} as const
const lbl = { fontSize: 11, fontWeight: 600, letterSpacing: '.06em', color: 'var(--muted)' } as const

/** Mobile settings (section 5.13): full screen, with Connected AI and General in sequence instead of section tabs. */
export function SettingsScreen({ hosts, lang, onLang, onBack, note, push, onError, onAdmin }: Props) {
  const { t } = useI18n()
  const { settings, patch, usage } = usePitterSettings()
  const keys = sendKeys()
  const live = hosts.filter((h) => h.state === 'connected')
  // Screen status shows the devices reported by the daemon, regardless of the orca connection.
  const screenHosts = hosts.filter((h) => h.daemon?.screen)
  const remote = live.filter((h) => !h.isLocal).length
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 37,
        background: 'var(--bg)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '12px 8px 8px' }}>
        <IconButton label={t('mobile.back')} onClick={onBack}>
          <BackIcon size={20} />
        </IconButton>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>{t('settings.title')}</h1>
      </div>
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: '4px 16px 24px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        {onAdmin && (
          <>
            <span style={{ ...lbl, padding: '6px 4px 0' }}>{t('mobile.admin')}</span>
            <div style={card}>
              {(['hosts', 'remote'] as const).map((kind, i) => (
                <button
                  key={kind}
                  onClick={() => onAdmin(kind)}
                  style={{
                    width: '100%',
                    minHeight: 52,
                    padding: '0 14px',
                    display: 'flex',
                    alignItems: 'center',
                    borderTop: i ? '1px solid var(--line)' : 'none',
                    fontSize: 14,
                    color: 'var(--text)',
                  }}
                >
                  {t(`mobile.admin.${kind}`)}
                  <span aria-hidden style={{ marginLeft: 'auto', color: 'var(--muted)', fontSize: 18 }}>
                    ›
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
        <span style={{ ...lbl, padding: '10px 4px 0' }}>{t('settings.ai')}</span>
        {live.map((h) => {
          const u = usage[h.id]
          return (
            <section key={h.id} aria-label={h.name} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {live.length > 1 && (
                <span style={{ fontSize: 12, color: 'var(--muted)', padding: '0 4px' }}>{h.name}</span>
              )}
              {u instanceof Error && (
                <div style={{ ...card, padding: 14, fontSize: 13, color: 'var(--redtext)' }}>{u.message}</div>
              )}
              {u === undefined && (
                <div style={{ ...card, padding: 14, fontSize: 13, color: 'var(--muted)' }}>{t('usage.loading')}</div>
              )}
              {u &&
                !(u instanceof Error) &&
                u.engines.map((e) => (
                  <div
                    key={e.engine}
                    style={{ ...card, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}
                  >
                    <EngineHead e={e} size={32} />
                    {e.windows.slice(0, 2).map((w) => (
                      <UsageBar key={w.kind} w={w} compact />
                    ))}
                  </div>
                ))}
            </section>
          )
        })}
        <span style={{ ...lbl, padding: '10px 4px 0' }}>{t('settings.general')}</span>
        <div style={card}>
          <Row label={t('settings.theme')} tall={false}>
            <Segment
              big
              value={settings.theme}
              options={(['dark', 'light', 'system'] as const).map((v) => ({
                value: v,
                label: t(`settings.theme.${v}`),
              }))}
              onPick={(theme) => void patch({ theme })}
            />
          </Row>
          <Row label={t('settings.language')} tall={false}>
            <Segment
              big
              value={lang}
              options={[
                { value: 'en' as const, label: 'English' },
                { value: 'ko' as const, label: '한국어' },
              ]}
              onPick={onLang}
            />
          </Row>
          <Row label={t('settings.chatSendShortcut')}>
            <select
              aria-label={t('settings.chatSendShortcut')}
              value={settings.chatSendShortcut}
              onChange={(e) => void patch({ chatSendShortcut: e.target.value as PitterSettings['chatSendShortcut'] })}
              style={{
                background: 'var(--surface)',
                color: 'var(--text)',
                fontSize: 16,
                minHeight: 44,
                border: '1px solid var(--line)',
                borderRadius: 8,
              }}
            >
              {(['enter', 'mod-enter', 'shift-enter'] as const).map((v) => (
                <option key={v} value={v}>
                  {keys[v]}
                </option>
              ))}
            </select>
          </Row>
          <Row label={t('settings.chatQueueFollowUps')}>
            <Box
              label={t('settings.chatQueueFollowUps')}
              checked={settings.chatQueueFollowUps}
              onChange={(chatQueueFollowUps) => void patch({ chatQueueFollowUps })}
            />
          </Row>
          <Row label={t('mobile.remoteDaemons')}>
            <span className="mono" style={{ fontSize: 12, color: remote ? 'var(--green)' : 'var(--muted)' }}>
              {t('mobile.remoteCount', { count: remote })}
            </span>
          </Row>
          {push && <PushRow push={push} lang={lang} {...(onError ? { onError } : {})} />}
          <Row label={t('mobile.needsYouAlerts')}>
            <Box
              label={t('mobile.needsYouAlerts')}
              checked={settings.notify.needsYou}
              onChange={(v) => void patch({ notify: { needsYou: v } })}
            />
          </Row>
          <Row label={t('mobile.alert80')} last>
            <Box
              label={t('mobile.alert80')}
              checked={settings.usage.alert80}
              onChange={(v) => void patch({ usage: { alert80: v } })}
            />
          </Row>
        </div>
        <details className="mobile-prefs" style={card}>
          <summary>{t('mobile.moreAlerts')}</summary>
          {(['workDone', 'inbox', 'pushPr', 'dnd'] as const).map((k) => (
            <Row key={k} label={t(`settings.notify.${k}`)}>
              <Box
                label={t(`settings.notify.${k}`)}
                checked={settings.notify[k]}
                onChange={(v) => void patch({ notify: { [k]: v } })}
              />
            </Row>
          ))}
          {(['handoff', 'stopAt50'] as const).map((k) => (
            <Row key={k} label={t(`settings.${k}`)}>
              <Box
                label={t(`settings.${k}`)}
                checked={settings.usage[k]}
                onChange={(v) => void patch({ usage: { [k]: v } })}
              />
            </Row>
          ))}
          <p>{t('settings.usageNote')}</p>
        </details>
        <MenuEditor layout={settings.newTabMenuLayout} save={(newTabMenuLayout) => void patch({ newTabMenuLayout })} />
        {screenHosts.length > 0 && (
          <div style={{ ...card, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {screenHosts.map((h) => (
              <section key={h.id} aria-label={`${h.name} · ${t('screenSwitch.name')}`}>
                {screenHosts.length > 1 && <span style={{ fontSize: 12, color: 'var(--muted)' }}>{h.name}</span>}
                <ScreenSwitch host={h} />
              </section>
            ))}
          </div>
        )}
        <details className="mobile-fonts" style={{ ...card, padding: 14 }}>
          <summary>{t('settings.fonts')}</summary>
          <FontPanel />
        </details>
        <p className="mobile-shared-hint">{t('mobile.sharedHint')}</p>
        {(['conversation', 'terminal', 'editor', 'review', 'linkRouting', 'launch', 'general'] as const).map((page) => (
          <MobilePreferences key={page} page={page} />
        ))}
        {note && (
          <div style={{ padding: '4px 4px 0', fontSize: 13, color: 'var(--muted)', lineHeight: 1.5 }}>{note}</div>
        )}
      </div>
    </div>
  )
}

function MobilePreferences({ page }: { page: PreferencePage }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <details className="mobile-prefs" data-page={page} style={card} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t(page === 'general' ? 'mobile.moreGeneral' : `settings.${page}`)}</summary>
      {open && <PreferencePanel page={page} local={false} />}
    </details>
  )
}

function Row({
  label,
  children,
  last,
  tall = true,
}: {
  label: string
  children: ReactNode
  last?: boolean
  tall?: boolean
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        flexWrap: 'wrap',
        minHeight: tall ? 52 : 36,
        padding: tall ? '0 14px' : '10px 14px',
        borderBottom: last ? 'none' : '1px solid var(--line)',
        fontSize: 14,
      }}
    >
      <span>{label}</span>
      <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center' }}>{children}</span>
    </div>
  )
}

function Box({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      style={{ width: 20, height: 20 }}
    />
  )
}

/** Phone notification row: status text, turn on or off, send a test. */
function PushRow({ push, lang, onError }: { push: PushControl; lang: Lang; onError?: (e: unknown) => void }) {
  const { t } = useI18n()
  const [state, setState] = useState<PushState | undefined>()
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  useEffect(() => {
    let live = true
    pushState(push.env, push.api).then(
      (s) => live && setState(s),
      (e: unknown) => {
        if (live) setState('off')
        onError?.(e)
      },
    )
    return () => {
      live = false
    }
  }, [push, onError])
  const run = (f: () => Promise<PushState | void>) => {
    setBusy(true)
    f().then(
      (s) => {
        if (s) setState(s)
        setBusy(false)
      },
      (e: unknown) => {
        setBusy(false)
        onError?.(e)
      },
    )
  }
  const btn = {
    height: 32,
    padding: '0 12px',
    borderRadius: 8,
    border: '1px solid var(--line2)',
    background: 'transparent',
    color: 'var(--text)',
    fontSize: 13,
  } as const
  const note = (text: string) => (
    <span style={{ fontSize: 12.5, color: 'var(--muted)', textAlign: 'right' }}>{text}</span>
  )
  return (
    <Row label={t('mobile.push')}>
      {state === undefined && note('…')}
      {state === 'unsupported' && note(t('mobile.push.unsupported'))}
      {state === 'needsInstall' && note(t('mobile.push.needsInstall'))}
      {state === 'denied' && note(t('mobile.push.denied'))}
      {state === 'off' && (
        <button disabled={busy} onClick={() => run(() => enablePush(push.env, push.api, lang))} style={btn}>
          {t('mobile.push.turnOn')}
        </button>
      )}
      {state === 'on' && (
        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {sent && note(t('mobile.push.sent'))}
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await push.api.test()
                setSent(true)
              })
            }
            style={btn}
          >
            {t('mobile.push.test')}
          </button>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                setSent(false)
                return disablePush(push.env, push.api)
              })
            }
            style={btn}
          >
            {t('mobile.push.turnOff')}
          </button>
        </span>
      )}
    </Row>
  )
}
