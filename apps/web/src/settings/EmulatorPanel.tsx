import { Select } from '../theme/pick.js'
import type { DeviceListResponse, EmulatorPreferences } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { eligible, findTarget, identity } from '../device/opening.js'
import { useI18n } from '../i18n/index.js'
import { DeviceTools } from './DeviceTools.js'
import { usePitterSettings } from './SettingsProvider.js'

export function EmulatorPanel({ client, id }: { client: Pick<PitterClient, 'settings' | 'devices'>; id: string }) {
  const { t } = useI18n()
  const { settings, patch, loaded } = usePitterSettings()
  const profile = settings.emulatorByHost[id] ?? {}
  const enabled = profile.enabled !== false
  const mode = profile.mode ?? 'last-used'
  const [attempt, retry] = useState(0)
  const [result, set] = useState<{ attempt: number; list?: DeviceListResponse; error?: string }>()
  const list = result?.attempt === attempt ? result.list : undefined
  const error = result?.attempt === attempt ? result.error : undefined
  const fixed = list && findTarget(list, id, profile.fixed)
  const recent = profile.recent?.[0]
  const update = (change: EmulatorPreferences) => void patch({ emulatorByHost: { [id]: change } })
  useEffect(() => {
    if (!enabled || mode !== 'specific') return
    let live = true
    client.devices.list(id).then(
      (list) => {
        if (live) set({ attempt, list })
      },
      (e: unknown) => {
        if (live) set({ attempt, error: e instanceof Error ? e.message : String(e) })
      },
    )
    return () => {
      live = false
    }
  }, [client, id, attempt, mode, enabled])
  const openingMode = () => (
    <>
      <label data-setting="emulatorEnable">
        <span>
          {t('settings.emulatorEnable')}
          <small>{t('settings.emulatorHint')}</small>
        </span>
        <input
          type="checkbox"
          checked={enabled}
          disabled={!loaded}
          onChange={(e) => {
            retry((n) => n + 1)
            update({ enabled: e.target.checked })
          }}
        />
      </label>
      <label data-setting="emulatorMode">
        <span>{t('settings.emulatorMode')}</span>
        <Select
          compact
          aria-label={t('settings.emulatorMode')}
          disabled={!enabled || !loaded}
          value={mode}
          onChange={(v) => {
            retry((n) => n + 1)
            update({ mode: v === 'ask' || v === 'specific' ? v : 'last-used' })
          }}
          options={[
            { value: 'last-used', label: t('settings.emulatorLast') },
            { value: 'ask', label: t('settings.emulatorAsk') },
            { value: 'specific', label: t('settings.emulatorSpecific') },
          ]}
        />
      </label>
    </>
  )
  const devicePicker = () => (
    <>
      {mode === 'specific' && (
        <label data-setting="emulatorDefault">
          <span>
            {t('settings.emulatorDefault')}
            <small>{t('settings.emulatorFallback')}</small>
          </span>
          <Select
            compact
            aria-label={t('settings.emulatorDefault')}
            disabled={!enabled || !loaded || !list}
            value={fixed?.id ?? (profile.fixed ? 'missing' : '')}
            onChange={(v) => {
              const d = list?.devices.find((d) => d.id === v && d.hostId === id)
              update({ fixed: d ? identity(d) : null })
            }}
            options={[
              {
                value: '',
                label: enabled && !list && !error ? t('device.pick.loading') : t('device.pick.title'),
              },
              ...(profile.fixed && !fixed
                ? [
                    {
                      value: 'missing',
                      label: `${profile.fixed.name}${list ? ' · ' + t('settings.emulatorNotFound') : ''}`,
                      disabled: true,
                    },
                  ]
                : []),
              ...(list?.devices
                .filter((d) => d.hostId === id)
                .map((d) => ({
                  value: d.id,
                  label: `${d.os ?? t(d.platform === 'ios' ? 'device.ios' : 'device.android')} · ${d.name} · ${t(
                    !eligible(list, d) || !identity(d)
                      ? 'settings.emulatorUnavailable'
                      : d.state === 'booted'
                        ? 'device.state.booted'
                        : 'device.state.shutdown',
                  )}`,
                  disabled: !eligible(list, d) || !identity(d),
                })) ?? []),
            ]}
          />
        </label>
      )}
    </>
  )
  const recentDevices = () => (
    <>
      {mode === 'specific' && enabled && (
        <div className="cleanup-actions">
          {error && <span role="alert">{error}</span>}
          {list && !list.devices.length && <span>{t('device.pick.empty')}</span>}
          <button disabled={!error && !list} onClick={() => retry((n) => n + 1)}>
            {t('settings.emulatorRefresh')}
          </button>
        </div>
      )}
      <div className="prefs-list" data-setting="emulatorRecent">
        <div className="prefs-title" style={{ padding: '12px 16px' }}>
          <span>
            {t('settings.emulatorRecent')}
            <small>{recent?.name ?? t('settings.emulatorNone')}</small>
          </span>
          <button disabled={!recent || !loaded} onClick={() => update({ recent: [] })}>
            {t('settings.emulatorClear')}
          </button>
        </div>
      </div>
      {enabled && (
        <>
          <div data-setting="emulatorTools">
            <DeviceTools page="emulator" id={id} client={client.settings} />
            <a
              href="https://developer.android.com/studio"
              target="_blank"
              rel="noopener noreferrer"
              style={{ fontSize: 13, color: 'var(--blue)' }}
            >
              {t('device.getStudio')}
            </a>
          </div>
          <Examples />
        </>
      )}
    </>
  )
  return (
    <>
      <div className="prefs-list">
        {openingMode()}
        {devicePicker()}
      </div>
      {recentDevices()}
    </>
  )
}

function Examples() {
  const { t } = useI18n()
  const [result, set] = useState<{ prompt: string; ok: boolean }>()
  async function copy(prompt: string) {
    try {
      await navigator.clipboard.writeText(prompt)
      set({ prompt, ok: true })
    } catch {
      set({ prompt, ok: false })
    }
  }
  return (
    <section className="prefs-group" data-setting="emulatorExamples">
      <h3 className="settings-caption">{t('settings.emulatorExamples')}</h3>
      <div className="prefs-list">
        <small style={{ padding: '10px 16px' }}>{t('settings.emulatorExampleHint')}</small>
        {[t('settings.emulatorFirst'), t('settings.emulatorCart'), t('settings.emulatorQr')].map((prompt) => (
          <div
            key={prompt}
            className="quick-row tool-row"
            style={{ padding: '12px 16px', fontSize: 13, borderTop: '1px solid var(--line)' }}
          >
            <span style={{ userSelect: 'text', lineHeight: 1.55, flex: '1 1 200px' }}>
              {prompt}
              {result?.prompt === prompt && (
                <small role="status">{t(result.ok ? 'settings.emulatorCopied' : 'settings.emulatorError')}</small>
              )}
            </span>
            <div className="cleanup-actions">
              <button onClick={() => void copy(prompt)}>{t('settings.emulatorCopy')}</button>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
