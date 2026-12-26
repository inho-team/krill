import { Select } from '../theme/pick.js'
import { useLayoutEffect, useRef, useState } from 'react'
import {
  ansiKeys,
  terminalColorKeys,
  ThemeColors,
  type TerminalColors,
  type TerminalColorKey,
  type CustomTheme,
} from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { terminalPalette, xtermTheme } from '../terminal/xterm-theme.js'
import { usePitterSettings } from './SettingsProvider.js'
import { readTheme } from './theme-import.js'

const core = [
  'foreground',
  'background',
  'cursor',
  'cursorAccent',
  'selectionBackground',
  'selectionForeground',
] as const
type Target = TerminalColorKey | 'dividerColor'
function isNamed(k: Target): k is (typeof core)[number] | 'dividerColor' {
  return k === 'dividerColor' || core.some((c) => c === k)
}
function Preview({ colors }: { colors: TerminalColors }) {
  return (
    <div className="color-sample mono" style={{ background: colors.background, color: colors.foreground }}>
      <span style={{ color: colors.green }}>$ </span>git status{' '}
      <span
        style={{
          color: colors.selectionForeground,
          background: colors.selectionBackground ? colors.selectionBackground + '4d' : undefined,
        }}
      >
        main
      </span>{' '}
      <span style={{ background: colors.cursor, color: colors.cursorAccent }}>_</span>
      <div>
        {ansiKeys.map((k) => (
          <i key={k} style={{ background: colors[k] }} />
        ))}
      </div>
    </div>
  )
}

export function TerminalColorsPanel() {
  const { settings: s, light, patch } = usePitterSettings()
  const { t } = useI18n()
  const [slot, setSlot] = useState(light && s.terminalUseSeparateLightTheme)
  const [target, setTarget] = useState<Target>('foreground')
  const [draft, setDraft] = useState<string | null>(null)
  const [name, rename] = useState('')
  const [imported, preview] = useState<Omit<CustomTheme, 'id'>>()
  const [error, fail] = useState(false)
  const [reading, read] = useState(false)
  const [remove, ask] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const source = useRef<HTMLSpanElement>(null)
  const [defaults, setDefaults] = useState<TerminalColors>({})
  const [line, setLine] = useState('#444444')
  const darkOrLight = slot ? 'light' : 'dark'
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      const el = source.current!
      const theme = xtermTheme(el)
      const values: TerminalColors = { cyan: '#00bbbb', brightCyan: '#55ffff' }
      for (const k of terminalColorKeys) {
        const value = theme[k]
        if (value && /^#[a-f0-9]{6}$/i.test(value)) values[k] = value
      }
      values.selectionBackground = '#e8b86b'
      values.selectionForeground = values.foreground
      setDefaults(values)
      setLine(getComputedStyle(el).getPropertyValue('--line').trim() || '#444444')
    })
    return () => cancelAnimationFrame(frame)
  }, [slot, s.skin, light, s.terminalUseSeparateLightTheme])
  const divider = slot ? 'terminalDividerColorLight' : 'terminalDividerColorDark'
  const group = slot ? 'terminalColorOverridesLight' : 'terminalColorOverrides'
  const chosen = slot ? 'terminalCustomLight' : 'terminalCustomDark'
  const overrides = s[group]
  const disabled = slot && !s.terminalUseSeparateLightTheme
  const palette = { ...defaults, ...terminalPalette(s, slot).colors }
  const original = (target === 'dividerColor' ? (s[divider] ?? line) : palette[target]) ?? '#000000'
  const value = draft ?? original
  const valid = /^#[a-f0-9]{6}$/i.test(value)
  const locked = disabled && target !== 'dividerColor'
  const resettable = target === 'dividerColor' ? s[divider] !== null : !!overrides[target]
  const label = (key: Target) => (isNamed(key) ? t(`settings.${key}`) : key)
  function select(k: Target) {
    setTarget(k)
    setDraft(null)
  }
  function apply(color: string | null) {
    if (locked) return
    if (target === 'dividerColor') void patch({ [divider]: color })
    else {
      const next = { ...overrides }
      if (color) next[target] = color
      else delete next[target]
      void patch({ [group]: next })
    }
    setDraft(null)
  }
  const themes = s.terminalCustomThemes
  function themeDraft() {
    const duplicate = themes.some((c) => c.name.toLowerCase() === name.trim().toLowerCase())
    const canSave =
      (valid || !!imported) && !!name.trim() && !duplicate && themes.length < 200 && !reading && !disabled && !error
    const colors =
      imported?.terminal ?? (valid && target !== 'dividerColor' ? { ...palette, [target]: value } : palette)
    return { duplicate, canSave, colors }
  }
  const { duplicate, canSave, colors } = themeDraft()
  const active = themes.find((c) => c.id === s[chosen])
  function save() {
    if (!canSave || !ThemeColors.safeParse(colors).success) return
    const theme: CustomTheme = {
      id: crypto.randomUUID(),
      name: name.trim(),
      terminal: colors,
      source: imported?.source ?? 'manual',
    }
    void patch({ terminalCustomThemes: [...themes, theme], [chosen]: theme.id, [group]: {} })
    preview(undefined)
    rename('')
    setDraft(null)
  }
  async function load(file: File) {
    read(true)
    fail(false)
    preview(undefined)
    try {
      const result = await readTheme(file)
      preview(result)
      rename(result.name)
    } catch {
      fail(true)
    } finally {
      read(false)
    }
  }
  const paletteFields = () => (
    <>
      <label>
        {t('settings.colorSlot')}
        <Select
          compact
          aria-label={t('settings.colorSlot')}
          value={darkOrLight}
          onChange={(v) => {
            setSlot(v === 'light')
            setDraft(null)
            ask('')
          }}
          options={[
            { value: 'dark', label: t('settings.colorBase') },
            { value: 'light', label: t('settings.colorLight') },
          ]}
        />
      </label>
      {disabled && <small>{t('settings.themeInactive')}</small>}
      <Preview colors={valid && target !== 'dividerColor' ? { ...palette, [target]: value } : palette} />
      <small>{t('settings.colorHint')}</small>
      <div className="color-grid">
        {([...core, 'dividerColor', ...ansiKeys] as const).map((k) => (
          <button
            type="button"
            data-setting={k}
            key={k}
            title={label(k)}
            aria-label={label(k)}
            aria-pressed={target === k}
            disabled={disabled && k !== 'dividerColor'}
            onClick={() => select(k)}
            style={{ background: k === 'dividerColor' ? (s[divider] ?? line) : palette[k] }}
          />
        ))}
      </div>
      <div className="color-edit">
        <span>{label(target)}</span>
        <input
          type="color"
          aria-label={t('settings.colorPicker')}
          disabled={locked}
          value={valid ? value : original}
          onChange={(e) => setDraft(e.target.value)}
        />
        <input
          type="text"
          className="mono"
          aria-label={t('settings.colorValue')}
          disabled={locked}
          value={value}
          maxLength={7}
          aria-invalid={!valid}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && valid) apply(value)
          }}
        />
      </div>
    </>
  )
  const importFields = () => (
    <>
      <strong data-setting="customThemes">
        {t('settings.customThemes')} · {themes.length}/200
      </strong>
      <div data-setting="importTheme">
        <div className="cleanup-actions">
          <button type="button" disabled={reading || disabled} onClick={() => picker.current?.click()}>
            {t('settings.importTheme')}
          </button>
        </div>
        <input
          ref={picker}
          hidden
          aria-label={t('settings.importTheme')}
          type="file"
          disabled={reading || disabled}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void load(file)
          }}
        />
        <small>{t('settings.themeHint')}</small>
      </div>
      {error && <small role="alert">{t('settings.themeError')}</small>}
      {imported && (
        <>
          <span>
            {t('settings.themePreview')} · {imported.source}
          </span>
          <Preview colors={{ ...defaults, ...imported.terminal }} />
        </>
      )}
    </>
  )
  const themeActions = () => (
    <>
      <label>
        {t('settings.themeName')}
        <input
          type="text"
          disabled={disabled || reading}
          maxLength={96}
          value={name}
          onChange={(e) => rename(e.target.value)}
        />
      </label>
      {duplicate && <small role="alert">{t('settings.themeDuplicate')}</small>}
      {themes.length >= 200 && <small role="alert">{t('settings.themeLimit')}</small>}
      <div className="cleanup-actions">
        <button disabled={!canSave} onClick={save}>
          {t('settings.saveTheme')}
        </button>
        {(imported || error) && (
          <button
            onClick={() => {
              preview(undefined)
              fail(false)
              rename('')
            }}
          >
            {t('settings.themeCancel')}
          </button>
        )}
        <a
          href={
            'data:application/json;charset=utf-8,' +
            encodeURIComponent(JSON.stringify({ name: active?.name ?? 'Pitter', terminal: palette }, null, 2))
          }
          download="pitter-theme.json"
        >
          {t('settings.exportTheme')}
        </a>
        {active && (
          <button
            onClick={() => {
              if (remove !== active.id) {
                ask(active.id)
                return
              }
              void patch({
                terminalCustomThemes: themes.filter((c) => c.id !== active.id),
                ...(s.terminalCustomDark === active.id ? { terminalCustomDark: null } : {}),
                ...(s.terminalCustomLight === active.id ? { terminalCustomLight: null } : {}),
              })
              ask('')
            }}
          >
            {t(remove === active.id ? 'settings.confirmDeleteTheme' : 'settings.deleteTheme')}
          </button>
        )}
      </div>
    </>
  )
  return (
    <details className="terminal-colors quick-editor" data-setting="terminalColors">
      <summary>{t('settings.terminalColors')}</summary>
      <span
        hidden
        ref={source}
        data-terminal-mode={slot || (!s.terminalUseSeparateLightTheme && light) ? 'light' : darkOrLight}
      />
      <fieldset>
        {paletteFields()}
        <div className="cleanup-actions">
          <button disabled={locked || !valid || value === original} onClick={() => apply(value)}>
            {t('settings.applyColor')}
          </button>
          <button disabled={locked || !resettable} onClick={() => apply(null)}>
            {t('settings.resetColor')}
          </button>
          <button
            disabled={!Object.keys(overrides).length && !s[divider]}
            onClick={() => {
              setDraft(null)
              void patch({ [group]: {}, [divider]: null })
            }}
          >
            {t('settings.resetSlot')}
          </button>
        </div>
        {importFields()}
        {themeActions()}
      </fieldset>
    </details>
  )
}
