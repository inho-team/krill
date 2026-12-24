import { ShortcutFile } from './ShortcutFile.js'
import { useState } from 'react'
import { translator, useI18n } from '../i18n/index.js'
import {
  actions,
  actionLabel,
  chord,
  combos,
  conflictOf,
  defaults,
  displayKeys,
  indexed,
  isAgentKey,
  normalizeKey,
  scopeOf,
  reserved,
  localOnly,
  saveBindings,
  useBindings,
  type Action,
  type Bindings,
} from './bindings.js'

const filters = ['keyAll', 'keyChanged', 'keyUnset', 'keyConflicts'] as const
const groups = ['keyGeneralGroup', 'keyTabGroup', 'keyEditorGroup', 'keyTerminalGroup', 'keyAgentGroup'] as const
function group(key: Action) {
  if (scopeOf(key) === 'editor') return 'keyEditorGroup'
  if (scopeOf(key) === 'terminal') return 'keyTerminalGroup'
  if (isAgentKey(key)) return 'keyAgentGroup'
  return [
    'newTerm',
    'newMenu',
    'newSimulator',
    'closeTab',
    'prevTab',
    'nextTab',
    'prevKind',
    'nextKind',
    'prevTerminal',
    'nextTerminal',
    'splitRight',
    'equalize',
    'agentDefaultTab',
    'browserTab',
    'browserSplit',
    'moveTabLeft',
    'moveTabRight',
    'tabIndex',
  ].includes(key)
    ? 'keyTabGroup'
    : 'keyGeneralGroup'
}

export function ShortcutEditor({ local }: { local: boolean }) {
  const { t, lang } = useI18n()
  const other = translator(lang === 'ko' ? 'en' : 'ko')
  const bindings = useBindings()
  const [record, setRecord] = useState<{ key: Action; index: number }>()
  const [error, setError] = useState('')
  const [query, search] = useState('')
  const [filter, filterBy] = useState<(typeof filters)[number]>('keyAll')
  const base = defaults(navigator.platform.startsWith('Mac'))
  function cancel() {
    setRecord(undefined)
    setError('')
  }
  function save(next: Bindings) {
    try {
      saveBindings(next)
      cancel()
    } catch {
      setError(t('settings.keyError'))
    }
  }
  function set(key: Action, value: string) {
    const conflict = conflictOf(bindings, key, value)
    if (conflict) return setError(t('settings.conflict', { action: actionLabel(conflict, t) }))
    save({ ...bindings, [key]: value })
  }
  function capture(key: Action, index: number, value: string) {
    if (!value) return setError(t('settings.keyInvalid'))
    if (indexed(key) && !value.match(/Digit[1-9]$/)) return setError(t('settings.keyDigit'))
    const next = normalizeKey(key, value)
    if (reserved(key, next, base[key])) return setError(t('settings.reserved'))
    const keys = combos(bindings[key])
    if (keys.some((v, i) => i !== index && v === next)) return setError(t('settings.keyDuplicate'))
    keys[index] = next
    set(key, keys.join(' '))
  }
  function remove(key: Action, index: number) {
    const values = combos(bindings[key])
    values.splice(index, 1)
    save({ ...bindings, [key]: values.join(' ') })
  }
  const fold = (v: string) =>
    v
      .toLowerCase()
      .replace(/⌥|option/g, 'alt')
      .replace(/⌘|command|cmd/g, 'meta')
      .replace(/control|⌃/g, 'ctrl')
      .replace(/⇧/g, 'shift')
      .replace(/\s+/g, '')
  const rows = actions
    .filter((key) => local || !localOnly(key))
    .map((key) => ({
      key,
      label: actionLabel(key, t),
      conflict: conflictOf(bindings, key, bindings[key]),
      modified: bindings[key] !== base[key],
      keys: combos(bindings[key]),
    }))
    .filter(({ key, label }) =>
      fold([label, actionLabel(key, other), key, bindings[key], displayKeys(bindings[key])].join('|')).includes(
        fold(query),
      ),
    )
  function matches(row: (typeof rows)[number], f: typeof filter) {
    return f === 'keyAll' || (f === 'keyChanged' ? row.modified : f === 'keyUnset' ? !row.keys.length : !!row.conflict)
  }
  const visible = rows.filter((row) => matches(row, filter))
  return (
    <>
      <span style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.6 }}>{t('settings.keyHelp')}</span>
      <div className="quick-editor binding-tools">
        <input
          type="search"
          value={query}
          maxLength={256}
          placeholder={t('settings.keySearch')}
          aria-label={t('settings.keySearch')}
          onChange={(e) => {
            cancel()
            search(e.target.value)
          }}
        />
        <select
          aria-label={t('settings.keyFilter')}
          value={filter}
          onChange={(e) => {
            cancel()
            filterBy(e.target.value as typeof filter)
          }}
        >
          {filters.map((f) => (
            <option key={f} value={f}>
              {t(`settings.${f}`)} ({rows.filter((row) => matches(row, f)).length})
            </option>
          ))}
        </select>
        <button
          disabled={!actions.some((key) => bindings[key] !== base[key])}
          onClick={() => {
            if (window.confirm(t('settings.keyConfirm'))) save(base)
          }}
        >
          {t('settings.keyResetAll')}
        </button>
      </div>
      {local && <ShortcutFile bindings={bindings} cancelRecord={cancel} />}
      {!visible.length && <small role="status">{t('settings.keyNoMatch')}</small>}
      {groups.map((section) => {
        const items = visible.filter((row) => group(row.key) === section)
        if (!items.length) return null
        return (
          <section className="shortcut-group" key={section}>
            <h3 className="settings-caption">
              {t(`settings.${section}`)} · {items.length}
            </h3>
            {section === 'keyAgentGroup' && <p>{t('settings.agentKeyHint')}</p>}
            <div className="prefs-list shortcut-list">
              {items.map(({ key, label, keys, modified, conflict }) => {
                const active = record?.key === key
                const index = active ? record.index : -1
                const slots = keys.length ? [...keys] : ['']
                if (index === keys.length && keys.length) slots.push('')
                return (
                  <div key={key} className="binding-row" data-setting={key}>
                    <span>{label}</span>
                    <div className="binding-options">
                      {slots.map((value, i) => (
                        <div key={i}>
                          <button
                            className="binding-key"
                            aria-label={i === 0 ? label : t('settings.keyAdded', { name: label, n: i + 1 })}
                            aria-pressed={index === i}
                            ref={(el) => {
                              if (el && index === i && document.activeElement !== el) el.focus()
                            }}
                            onClick={() => {
                              cancel()
                              if (index !== i) setRecord({ key, index: i })
                            }}
                            onBlur={() => {
                              if (index === i) cancel()
                            }}
                            onKeyDown={(e) => {
                              if (index !== i || e.key === 'Tab') return
                              e.stopPropagation()
                              e.preventDefault()
                              if (e.key === 'Escape') return cancel()
                              if (
                                e.repeat ||
                                e.nativeEvent.isComposing ||
                                ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)
                              )
                                return
                              if (e.key === 'Backspace' || e.key === 'Delete') return remove(key, i)
                              capture(key, i, chord(e))
                            }}
                          >
                            {index === i
                              ? t('settings.pressKeys')
                              : value
                                ? displayKeys(value) + (indexed(key) ? '–9' : '')
                                : t('settings.unassigned')}
                          </button>
                          {value && (
                            <button
                              aria-label={t('settings.keyRemove', { name: label, keys: displayKeys(value) })}
                              onClick={() => remove(key, i)}
                            >
                              ×
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                    {keys.length > 0 && index !== keys.length && (
                      <button
                        aria-label={t('settings.keyAdd', { name: label })}
                        onClick={() => {
                          setError('')
                          setRecord({ key, index: keys.length })
                        }}
                      >
                        +
                      </button>
                    )}
                    {keys.length > 1 && (
                      <button
                        aria-label={t('settings.keyRemoveAll', { name: label })}
                        onClick={() => save({ ...bindings, [key]: '' })}
                      >
                        {t('settings.keyClear')}
                      </button>
                    )}
                    <button disabled={!modified} onClick={() => set(key, base[key] ?? '')}>
                      {t('settings.keyReset')}
                    </button>
                    {active && indexed(key) && !error && (
                      <small className="binding-hint">{t('settings.keyDigit')}</small>
                    )}
                    {active && error ? (
                      <small role="alert">{error}</small>
                    ) : (
                      conflict && <small>{t('settings.conflict', { action: actionLabel(conflict, t) })}</small>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}
      {!record && error && <span role="alert">{error}</span>}
    </>
  )
}
