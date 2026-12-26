import { Select } from '../theme/pick.js'
import { DEFAULT_SETTINGS, PREFERENCE_OPTIONS } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from './SettingsProvider.js'
import { FONTS, terminalFontOf, chatFontOf } from './appearance.js'
import { useMobileLayout } from '../mobile/layout.js'
import { terminalOptions } from '../terminal/pane-preferences.js'
import { fontKeys, pickFonts } from './device-fonts.js'

const options = {
  ...PREFERENCE_OPTIONS,
  terminalSize: Array.from({ length: 25 }, (_, i) => 8 + i),
  terminalFont: FONTS.map((f) => f.font),
}
const sections = [
  ['interface', ['appFontFamily', 'appFontSize']],
  [
    'conversation',
    [
      'nativeChatMatchTerminalInterface',
      'nativeChatFontFamily',
      'nativeChatFontSize',
      'nativeChatCodeFontSize',
      'nativeChatLineHeight',
    ],
  ],
  [
    'terminal',
    [
      'terminalFont',
      'terminalSize',
      'terminalFontWeight',
      'terminalFontWeightBold',
      'terminalLineHeight',
      'terminalLigatures',
    ],
  ],
  [
    'editor',
    [
      'editorFontFamily',
      'editorFontSize',
      'editorFontWeight',
      'editorLineHeight',
      'editorLigatures',
      'codeFontSmoothing',
    ],
  ],
] as const
export function FontPanel() {
  const { settings: s, light, loaded, patch, localFonts, setLocalFonts } = usePitterSettings()
  const { t } = useI18n()
  const term = terminalFontOf(s)
  const shown = terminalOptions(s, useMobileLayout(), light)
  const previews = {
    interface: { fontSize: s.appFontSize },
    conversation: chatFontOf(s),
    terminal: { ...term, fontWeight: shown.fontWeight, lineHeight: shown.lineHeight },
    editor: {
      fontFamily:
        s.editorFontFamily === 'terminal'
          ? term.fontFamily
          : s.editorFontFamily === 'default'
            ? "'JetBrains Mono', monospace"
            : s.editorFontFamily + ', monospace',
      fontSize: s.editorFontSize,
      fontWeight: s.editorFontWeight,
      lineHeight: s.editorLineHeight,
      fontVariantLigatures: s.editorLigatures ? 'normal' : 'none',
    },
  }
  return (
    <div className="font-panel">
      <div className="prefs-list">
        <label>
          <span>
            {t('settings.localFonts')}
            <small>{t(localFonts ? 'settings.fontDevice' : 'settings.fontShared')}</small>
          </span>
          <input
            aria-label={t('settings.localFonts')}
            type="checkbox"
            checked={localFonts}
            disabled={!loaded}
            onChange={(e) => setLocalFonts(e.target.checked)}
          />
        </label>
      </div>
      <div className="prefs-title">
        <small>{t('settings.fontFallback')}</small>
        <button
          disabled={!loaded || fontKeys.every((k) => s[k] === DEFAULT_SETTINGS[k])}
          onClick={() => void patch(pickFonts(DEFAULT_SETTINGS))}
        >
          {t('settings.resetFonts')}
        </button>
      </div>
      {sections.map(([section, keys]) => (
        <section className="prefs-group" key={section} aria-label={t(`settings.${section}`)}>
          <div className="prefs-title">
            <h3 className="settings-caption">{t(`settings.${section}`)}</h3>
            <button
              disabled={!loaded || keys.every((k) => s[k] === DEFAULT_SETTINGS[k])}
              onClick={() => void patch(Object.fromEntries(keys.map((k) => [k, DEFAULT_SETTINGS[k]])))}
            >
              {t('settings.restoreGroup')}
            </button>
          </div>
          <div className="prefs-list">
            <div className="font-sample" data-font-preview={section} style={previews[section]}>
              {section === 'editor'
                ? 'const value = items.map(i => i.id)'
                : section === 'terminal'
                  ? '$ git status · 0O 1lI {} []'
                  : t('settings.fontSample')}
            </div>
            {keys.map((k) => {
              const v = s[k],
                choices = options[k],
                label = t(`settings.${k}`)
              const disabled =
                !loaded ||
                ((k === 'nativeChatFontFamily' || k === 'nativeChatFontSize') && s.nativeChatMatchTerminalInterface)
              return (
                <label key={k} data-setting={k}>
                  <span>{label}</span>
                  {typeof v === 'boolean' ? (
                    <input
                      type="checkbox"
                      disabled={disabled}
                      aria-label={label}
                      checked={v}
                      onChange={(e) => void patch({ [k]: e.target.checked })}
                    />
                  ) : (
                    <Select
                      compact
                      aria-label={label}
                      disabled={disabled}
                      value={String(v)}
                      onChange={(to) => void patch({ [k]: choices.find((value) => String(value) === to) })}
                      options={choices.map((value) => ({
                        value: String(value),
                        label:
                          value === 'auto' || value === 'on' || value === 'off'
                            ? t(`settings.render.${value}`)
                            : value === 'default' || value === 'terminal' || value === 'native' || value === 'grayscale'
                              ? t(`settings.${value}`)
                              : k === 'terminalFont'
                                ? (FONTS.find((f) => f.font === value)?.label ?? String(value))
                                : k.endsWith('Size')
                                  ? value + ' px'
                                  : String(value),
                      }))}
                    />
                  )}
                </label>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
