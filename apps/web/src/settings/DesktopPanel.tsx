import { useEffect, useState } from 'react'
import { delayChoices, type DesktopOptions } from '@pitter/protocol'
import type { DesktopState, AwakeSetting } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from './SettingsProvider.js'
import { useAwake } from './useAwake.js'

export function DesktopPanel() {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const api = window.pitter?.desktopOptions
  const awake = useAwake(true)
  const [state, set] = useState<DesktopState>()
  const [busy, wait] = useState(false)
  const [failed, fail] = useState(false)
  useEffect(() => {
    let live = true
    api?.get().then(
      (s) => {
        if (live) set(s)
      },
      () => {
        if (live) fail(true)
      },
    )
    return () => {
      live = false
    }
  }, [api])
  async function change(value?: Partial<DesktopOptions>) {
    if (!api || busy) return
    wait(true)
    fail(false)
    try {
      if (value) {
        const next = await api.patch(value)
        if (!next) throw Error()
        set(next)
      } else if (!(await api.check())) throw Error()
    } catch {
      fail(true)
    } finally {
      wait(false)
    }
  }
  const options = state?.options
  const mode = awake.state?.mode
  const tray = window.pitter?.platform === 'darwin' ? 'showMenuBarIcon' : 'minimizeToTrayOnClose'
  const power = (value: AwakeSetting) => {
    fail(false)
    void awake.update(value).catch(() => fail(true))
  }
  const powerSettings = () => (
    <>
      {window.pitter?.caffeinate && (
        <>
          <h3 className="settings-caption">{t('awake.title')}</h3>
          {awake.state && mode ? (
            <div className="prefs-list">
              <label data-setting="computerAwakeMode">
                <span>
                  {t('settings.computerAwakeMode')}
                  <small>{t(`awake.${mode}Hint`)}</small>
                </span>
                <select
                  disabled={awake.busy}
                  aria-label={t('settings.computerAwakeMode')}
                  value={mode}
                  onChange={(e) => power({ mode: e.target.value as AwakeSetting['mode'], screen: awake.state!.screen })}
                >
                  {(['on', 'agents', 'off'] as const).map((m) => (
                    <option key={m} value={m}>
                      {t(`awake.${m}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label data-setting="keepScreenOn">
                <span>
                  {t('awake.screen')}
                  {awake.state.active && <small>{t('awake.now')}</small>}
                </span>
                <input
                  aria-label={t('awake.screen')}
                  type="checkbox"
                  checked={mode !== 'off' && awake.state.screen}
                  disabled={awake.busy || mode === 'off'}
                  onChange={(e) => power({ mode, screen: e.target.checked })}
                />
              </label>
            </div>
          ) : (
            !awake.failed && <small>{t('hostPrefs.loading')}</small>
          )}
        </>
      )}
    </>
  )
  const updateSettings = () => (
    <>
      <div className="prefs-list">
        {options && (
          <>
            <label data-setting="automaticUpdateMode">
              <span>
                {t('settings.automaticUpdateMode')}
                <small>{t('settings.releaseHint')}</small>
              </span>
              <select
                aria-label={t('settings.automaticUpdateMode')}
                disabled={busy}
                value={options.automaticUpdateMode}
                onChange={(e) =>
                  void change({ automaticUpdateMode: e.target.value as DesktopOptions['automaticUpdateMode'] })
                }
              >
                {(['off', 'notify', 'auto'] as const).map((m) => (
                  <option key={m} value={m}>
                    {t(`settings.release.${m}`)}
                  </option>
                ))}
              </select>
            </label>
            <label data-setting="updateDelayDays">
              <span>
                {t('settings.updateDelayDays')}
                <small>{t('settings.delayHint')}</small>
              </span>
              <select
                aria-label={t('settings.updateDelayDays')}
                disabled={busy || options.automaticUpdateMode === 'off'}
                value={options.updateDelayDays}
                onChange={(e) =>
                  void change({ updateDelayDays: Number(e.target.value) as DesktopOptions['updateDelayDays'] })
                }
              >
                {delayChoices.map((n) => (
                  <option key={n} value={n}>
                    {n === 0
                      ? t('settings.noDelay')
                      : n === 1
                        ? t('settings.oneDay')
                        : t('settings.releaseDays', { n })}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <label data-setting="checkAgentCliUpdates">
          <span>
            {t('settings.checkAgentCliUpdates')}
            <small>{t('settings.cliHint')}</small>
          </span>
          <input
            type="checkbox"
            aria-label={t('settings.checkAgentCliUpdates')}
            checked={settings.checkAgentCliUpdates}
            onChange={(e) => void patch({ checkAgentCliUpdates: e.target.checked })}
          />
        </label>
      </div>
    </>
  )
  return (
    <>
      <h3 className="settings-caption">{t('settings.display')}</h3>
      <div className="prefs-list">
        {(['showTitlebarAppName', 'reduceVisualEffects'] as const).map((key) => (
          <label data-setting={key} key={key}>
            <span>{t(`settings.${key}`)}</span>
            <input type="checkbox" checked={settings[key]} onChange={(e) => void patch({ [key]: e.target.checked })} />
          </label>
        ))}
        {options && (
          <label data-setting={tray}>
            <span>
              {t(`settings.${tray}`)}
              <small>{t(tray === 'showMenuBarIcon' ? 'settings.dockHint' : 'settings.trayHint')}</small>
            </span>
            <input
              aria-label={t(`settings.${tray}`)}
              type="checkbox"
              disabled={busy}
              checked={options[tray]}
              onChange={(e) => void change({ [tray]: e.target.checked })}
            />
          </label>
        )}
      </div>
      {powerSettings()}
      <h3 className="settings-caption">{t('settings.updateSection')}</h3>
      {updateSettings()}
      {state?.canCheck && (
        <div className="prefs-title">
          <button disabled={busy} onClick={() => void change()}>
            {t('settings.updateNow')}
          </button>
        </div>
      )}
      {(!api || (state && !state.canCheck)) && <p>{t(api ? 'settings.packagedOnly' : 'settings.desktopOnly')}</p>}
      {(failed || awake.failed) && <p role="alert">{t('settings.desktopError')}</p>}
    </>
  )
}
