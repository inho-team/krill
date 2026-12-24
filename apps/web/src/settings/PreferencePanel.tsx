import { encodingName } from './diff-encoding.js'
import { TerminalColorsPanel } from './TerminalColorsPanel.js'
import { terminalPalettes, DEFAULT_PREFERENCES, PREFERENCE_OPTIONS, type PreferenceKey } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from './SettingsProvider.js'
import { visiblePreference, preferenceGroups, type PreferenceGroup, type PreferencePage } from './preference-groups.js'

export function PreferencePanel({ page, local = true }: { page: PreferencePage; local?: boolean }) {
  const { settings, patch } = usePitterSettings()
  const { t } = useI18n()
  const entries = Object.entries(preferenceGroups[page]) as [PreferenceGroup, readonly PreferenceKey[]][]
  const groups = entries.map(([group, keys]) => [group, keys.filter((k) => visiblePreference(k, local))] as const)
  const resetColors = {
    terminalColorOverrides: {},
    terminalColorOverridesLight: {},
    terminalCustomDark: null,
    terminalCustomLight: null,
    terminalDividerColorDark: null,
    terminalDividerColorLight: null,
  }
  const customized =
    settings.terminalCustomDark ||
    settings.terminalCustomLight ||
    settings.terminalDividerColorLight ||
    settings.terminalDividerColorDark ||
    Object.keys(settings.terminalColorOverrides).length ||
    Object.keys(settings.terminalColorOverridesLight).length
  function display(k: PreferenceKey, value: string | number | boolean) {
    if (value === 'auto' || value === 'on' || value === 'off') return t(`settings.render.${value}`)
    if (k === 'openLinksInAppPlacement') return t(value === 'split' ? 'settings.linkSplit' : 'settings.linkTab')
    if (k === 'terminalLinkClickBehavior' || k === 'terminalUrlMiddleClickBehavior')
      return t(
        value === 'actions' ? 'settings.linkActions' : value === 'open' ? 'settings.linkOpen' : 'settings.linkNone',
      )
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
    if (k === 'sourceControlGroupOrder')
      return t(value === 'changes-first' ? 'settings.changesFirst' : 'settings.stagedFirst')
    if (k === 'sourceControlViewMode') return t(value === 'tree' ? 'settings.gitTree' : 'settings.gitList')
    if (k === 'diffFileEncoding') return encodingName(String(value))
    if (k === 'diffDefaultView') return t(value === 'inline' ? 'settings.diffInline' : 'settings.diffSplit')
    if (k === 'pinnedWorktreePlacement')
      return t(
        value === 'original' ? 'settings.pinOriginal' : value === 'both' ? 'settings.pinBoth' : 'settings.pinOnly',
      )
    if (k === 'promptCacheTtlMs') return t(value === 300_000 ? 'settings.cacheFiveMinutes' : 'settings.cacheOneHour')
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
              disabled={
                !(group === 'palette' && customized) && keys.every((k) => settings[k] === DEFAULT_PREFERENCES[k])
              }
              onClick={() =>
                void patch({
                  ...Object.fromEntries(keys.map((k) => [k, DEFAULT_PREFERENCES[k]])),
                  ...(group === 'palette' ? resetColors : {}),
                })
              }
            >
              {t('settings.restoreGroup')}
            </button>
          </div>
          <div className="prefs-list">
            {keys.map((k) => {
              if (k === 'promptCacheTtlMs' && !settings.promptCacheTimerEnabled) return null
              const value = settings[k]
              const label = t(`settings.${k}`)
              const choices = PREFERENCE_OPTIONS[k]
              const slot =
                k === 'terminalThemeDark'
                  ? 'terminalCustomDark'
                  : k === 'terminalThemeLight'
                    ? 'terminalCustomLight'
                    : undefined
              const custom = slot ? settings.terminalCustomThemes.find((c) => c.id === settings[slot]) : undefined
              const basePreview =
                custom?.terminal ??
                ((k === 'terminalThemeDark' || k === 'terminalThemeLight') && settings[k] !== 'default'
                  ? terminalPalettes[settings[k]]
                  : undefined)
              const colors =
                slot === 'terminalCustomDark' ? settings.terminalColorOverrides : settings.terminalColorOverridesLight
              const preview =
                slot && (basePreview || Object.keys(colors).length) ? { ...basePreview, ...colors } : undefined
              const disabled =
                (k === 'browserMemorySaverHours' && !settings.browserGuestWorktreeRetentionBudget) ||
                ((k === 'openLinksInAppInBackground' || k === 'openLinksInAppPlacement') && !settings.openLinksInApp) ||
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
                    {k === 'pinnedWorktreePlacement' && <small>{t('settings.pinHint')}</small>}
                    {k === 'rightSidebarOpenByDefault' && <small>{t('settings.rightDefaultHint')}</small>}
                    {k === 'showTasksButton' && <small>{t('settings.boardRailHint')}</small>}
                    {k === 'promptCacheTimerEnabled' && <small>{t('settings.cacheHint')}</small>}
                    {k === 'promptCacheTtlMs' && <small>{t('settings.cacheDurationHint')}</small>}
                    {k === 'diffFileEncoding' && <small>{t('settings.diffEncodingHint')}</small>}
                    {k === 'diffGuessFileEncoding' && <small>{t('settings.diffGuessHint')}</small>}
                    {k === 'showGitIgnoredFiles' && <small>{t('settings.gitIgnoredHint')}</small>}
                    {k === 'sourceControlCompareAgainstUpstream' && <small>{t('settings.upstreamHint')}</small>}
                    {k === 'nativeChatComposerMarkdown' && <small>{t('settings.draftHint')}</small>}
                    {k === 'rememberCodexChatPicks' && <small>{t('settings.rememberCodexHint')}</small>}
                    {k === 'nativeChatPromptSuggestions' && <small>{t('settings.promptHint')}</small>}
                    {k === 'nativeChatLinkPreviews' && <small>{t('settings.linkPreviewHint')}</small>}
                    {k === 'nativeChatMarkNewMessages' && <small>{t('settings.newHint')}</small>}
                    {k === 'primarySelectionMiddleClickPaste' && <small>{t('settings.selectionHint')}</small>}
                    {k === 'terminalGpuAcceleration' && <small>{t('settings.gpuHint')}</small>}
                    {k === 'terminalInlineImages' && <small>{t('settings.imagesHint')}</small>}
                    {k === 'terminalLigatures' && <small>{t('settings.ligaturesHint')}</small>}
                    {k === 'terminalCopyTrimsGutter' && <small>{t('settings.gutterHint')}</small>}
                    {k === 'terminalTuiScrollSensitivity' && <small>{t('settings.tuiHint')}</small>}
                    {k === 'browserGuestWorktreeRetentionBudget' && <small>{t('settings.browserMemoryHint')}</small>}
                    {k === 'openLinksInApp' && <small>{t('settings.linkDesktop')}</small>}
                    {k === 'openLinksInAppModifierInverts' && <small>{t('settings.linkShift')}</small>}
                    {k === 'terminalLinkClickBehavior' && <small>{t('settings.linkCtrl')}</small>}
                    {k === 'openLinksInAppInBackground' && <small>{t('settings.linkFocus')}</small>}
                    {k === 'terminalRightClickToPaste' && <small>{t('settings.pasteHint')}</small>}
                    {k === 'editorEndOfLine' && <small>{t('settings.eolHint')}</small>}
                    {k === 'editorPreviewTabsEnabled' && <small>{t('settings.previewHint')}</small>}
                    {k === 'markdownDefaultViewMode' && <small>{t('settings.mdHint')}</small>}
                    {k === 'editorFormatOnSave' && <small>{t('settings.formatHint')}</small>}
                    {k === 'editorAutoSave' && <small>{t('settings.autoHint')}</small>}
                  </span>
                  {k === 'nativeChatContrast' ? (
                    <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
                      <input
                        type="range"
                        min={50}
                        max={150}
                        step={1}
                        aria-label={label}
                        aria-valuetext={value + '%'}
                        value={String(value)}
                        onChange={(e) => void patch({ nativeChatContrast: e.target.valueAsNumber })}
                        style={{ accentColor: 'var(--accent)', width: 'min(23vw,124px)' }}
                      />
                      <span style={{ minWidth: '4ch', textAlign: 'right' }}>{String(value)}%</span>
                    </span>
                  ) : k === 'browserMemorySaverHours' ? (
                    <input
                      key={String(value)}
                      aria-label={label}
                      type="number"
                      min={1}
                      max={168}
                      step={1}
                      disabled={disabled}
                      defaultValue={String(value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur()
                        if (e.key === 'Escape') {
                          e.stopPropagation()
                          e.currentTarget.value = String(value)
                          e.currentTarget.blur()
                        }
                      }}
                      onBlur={(e) => {
                        const input = e.currentTarget
                        const hours = Number.isFinite(input.valueAsNumber)
                          ? Math.max(1, Math.min(168, Math.round(input.valueAsNumber)))
                          : Number(value)
                        input.value = String(hours)
                        if (hours !== value) void patch({ browserMemorySaverHours: hours })
                      }}
                    />
                  ) : typeof value === 'boolean' ? (
                    <input
                      type="checkbox"
                      aria-label={label}
                      checked={value}
                      onChange={(e) => void patch({ [k]: e.target.checked })}
                    />
                  ) : (
                    <select
                      aria-label={label}
                      value={custom?.id ?? value}
                      disabled={disabled}
                      onChange={(e) => {
                        const index = e.target.selectedIndex
                        if (slot && index >= choices.length) void patch({ [slot]: e.target.value })
                        else void patch({ [k]: choices[index], ...(slot ? { [slot]: null } : {}) })
                      }}
                    >
                      {choices.map((v) => (
                        <option key={String(v)} value={String(v)}>
                          {display(k, v)}
                        </option>
                      ))}
                      {slot &&
                        settings.terminalCustomThemes.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                    </select>
                  )}
                </label>
              )
            })}
          </div>
          {group === 'palette' && <TerminalColorsPanel />}
        </section>
      ))}
    </>
  )
}
