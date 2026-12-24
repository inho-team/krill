import { quickMoveKey } from './bindings.js'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { actions, chord, defaults, displayKeys, saveBindings, useBindings, type Action } from './bindings.js'

export function ShortcutEditor() {
  const { t } = useI18n()
  const bindings = useBindings()
  const [record, setRecord] = useState<Action>()
  const [error, setError] = useState('')
  const base = defaults(navigator.platform.startsWith('Mac'))
  function set(key: Action, value: string) {
    if (value === quickMoveKey()) return setError(t('settings.reserved'))
    const conflict = actions.find((other) => other !== key && value && bindings[other] === value)
    if (conflict) return setError(t('settings.conflict', { action: t(`settings.${conflict}`) }))
    if (value && value !== base[key] && /^(Control|Meta)\+(Shift\+)?(Key[QWRSTVXCZ]|Comma)$/.test(value))
      return setError(t('settings.reserved'))
    try {
      saveBindings({ ...bindings, [key]: value })
      setError('')
      setRecord(undefined)
    } catch {
      setError(t('settings.keyError'))
    }
  }
  return (
    <>
      <span style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.6 }}>{t('settings.keyHelp')}</span>
      <div className="prefs-list shortcut-list">
        {actions.map((key) => {
          const label = t(`settings.${key}`)
          return (
            <div key={key} className="binding-row" data-setting={key}>
              <span>{label}</span>
              <button
                className="binding-key"
                aria-label={label}
                aria-pressed={record === key}
                onClick={() => {
                  setError('')
                  setRecord(record === key ? undefined : key)
                }}
                onBlur={() => {
                  if (record === key) {
                    setRecord(undefined)
                    setError('')
                  }
                }}
                onKeyDown={(e) => {
                  if (record !== key || e.key === 'Tab') return
                  e.stopPropagation()
                  e.preventDefault()
                  if (e.key === 'Escape') {
                    setRecord(undefined)
                    setError('')
                    return
                  }
                  if (e.repeat || e.nativeEvent.isComposing || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key))
                    return
                  if (e.key === 'Backspace' || e.key === 'Delete') return set(key, '')
                  const value = chord(e)
                  if (!value) return setError(t('settings.keyInvalid'))
                  set(key, value)
                }}
              >
                {record === key ? t('settings.pressKeys') : displayKeys(bindings[key]) || t('settings.unassigned')}
              </button>
              <button disabled={bindings[key] === base[key]} onClick={() => set(key, base[key])}>
                {t('settings.keyReset')}
              </button>
              {record === key && error && <small role="alert">{error}</small>}
            </div>
          )
        })}
      </div>
      {!record && error && <span role="alert">{error}</span>}
    </>
  )
}
