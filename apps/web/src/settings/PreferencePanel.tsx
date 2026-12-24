import { terminalPalettes, DEFAULT_PREFERENCES, PREFERENCE_OPTIONS, type PreferenceKey } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from './SettingsProvider.js'
import { preferenceGroups, type PreferenceGroup, type PreferencePage } from './preference-groups.js'

export function PreferencePanel({ page }: { page: PreferencePage }) {
  const { settings, patch } = usePitterSettings()
  const { t } = useI18n()
  const groups = Object.entries(preferenceGroups[page]) as [PreferenceGroup, readonly PreferenceKey[]][]
  function display(k: PreferenceKey, value: string | number | boolean) {
    if (k === 'editorThemeDark' || k === 'editorThemeLight')
      return t(
        value === 'default'
          ? 'settings.editorFollowTheme'
          : value === 'dark'
            ? 'settings.theme.dark'
            : 'settings.theme.light',
      )
    if (value === 'default' || value === 'terminal' || value === 'full' || value === 'wide' || value === 'comfortable')
      return t(`settings.${value}`)
    if (k === 'editorKeybindings') return 'Vim'
    if (k === 'markdownDefaultViewMode') return t(value === 'rich' ? 'settings.mdRich' : 'settings.mdSource')
    if (k === 'editorEndOfLine') return value === 'auto' ? t('settings.eolAuto') : String(value).toUpperCase()
    if (k === 'diffDefaultView') return t(value === 'inline' ? 'settings.diffInline' : 'settings.diffSplit')
    if (k.endsWith('Ms')) return value + ' ms'
    if (k.endsWith('Opacity')) return value + '%'
    if (/Size$|Padding[XY]$|Px$/.test(k)) return value + ' px'
    return String(value)
  }
  return (
    <>
      {groups.map(([group, keys]) => (
        <section key={group} className="prefs-group">
          <div className="prefs-title">
            <h3 className="settings-caption">{t(`settings.${group}`)}</h3>
            <button
              disabled={keys.every((k) => settings[k] === DEFAULT_PREFERENCES[k])}
              onClick={() => void patch(Object.fromEntries(keys.map((k) => [k, DEFAULT_PREFERENCES[k]])))}
            >
              {t('settings.restoreGroup')}
            </button>
          </div>
          <div className="prefs-list">
            {keys.map((k) => {
              const value = settings[k]
              const label = t(`settings.${k}`)
              const choices = PREFERENCE_OPTIONS[k]
              const preview =
                (k === 'terminalThemeDark' || k === 'terminalThemeLight') && settings[k] !== 'default'
                  ? terminalPalettes[settings[k]]
                  : undefined
              const disabled =
                (k === 'terminalThemeLight' && !settings.terminalUseSeparateLightTheme) ||
                (k === 'editorAutoSaveDelayMs' && !settings.editorAutoSave) ||
                ((k === 'nativeChatFontFamily' || k === 'nativeChatFontSize') &&
                  settings.nativeChatMatchTerminalInterface)
              return (
                <label key={k} data-setting={k}>
                  <span>
                    {label}
                    {preview && (
                      <small
                        aria-hidden="true"
                        className="palette-preview"
                        style={{ background: preview.background, color: preview.foreground }}
                      >
                        <b style={{ color: preview.green }}>$</b> git status <b style={{ color: preview.blue }}>main</b>
                      </small>
                    )}
                    {k === 'terminalRightClickToPaste' && <small>{t('settings.pasteHint')}</small>}
                    {k === 'editorEndOfLine' && <small>{t('settings.eolHint')}</small>}
                    {k === 'editorPreviewTabsEnabled' && <small>{t('settings.previewHint')}</small>}
                    {k === 'markdownDefaultViewMode' && <small>{t('settings.mdHint')}</small>}
                    {k === 'editorFormatOnSave' && <small>{t('settings.formatHint')}</small>}
                    {k === 'editorAutoSave' && <small>{t('settings.autoHint')}</small>}
                  </span>
                  {typeof value === 'boolean' ? (
                    <input
                      type="checkbox"
                      aria-label={label}
                      checked={value}
                      onChange={(e) => void patch({ [k]: e.target.checked })}
                    />
                  ) : (
                    <select
                      aria-label={label}
                      value={value}
                      disabled={disabled}
                      onChange={(e) => void patch({ [k]: choices[e.target.selectedIndex] })}
                    >
                      {choices.map((v) => (
                        <option key={String(v)} value={String(v)}>
                          {display(k, v)}
                        </option>
                      ))}
                    </select>
                  )}
                </label>
              )
            })}
          </div>
        </section>
      ))}
    </>
  )
}
