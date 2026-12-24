import { terminalPaletteNames } from './terminal-palettes.js'
import * as z from 'zod'

// 첫 값은 기존 Pitter 동작을 유지하는 초기값이다. 같은 목록으로 PATCH와 선택지를 검증한다.
const toggle = [false, true] as const
const enabled = [true, false] as const
const weights = [400, 300, 500, 600, 700] as const
const editorSizes = [12.5, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24] as const
const opacity = [100, 90, 80, 70, 60, 50, 40] as const
const padding = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 28, 32] as const
export const PREFERENCE_OPTIONS = {
  appFontFamily: [
    'default',
    'system-ui',
    'Inter',
    'Noto Sans KR',
    'Apple SD Gothic Neo',
    'Malgun Gothic',
    'JetBrains Mono',
  ],
  appFontSize: [13, 11, 12, 14, 15, 16, 17, 18],
  codeFontSmoothing: ['grayscale', 'native'],
  browserGuestWorktreeRetentionBudget: enabled,
  browserMemorySaverHours: [4, ...Array.from({ length: 168 }, (_, i) => i + 1).filter((n) => n !== 4)],
  openLinksInApp: toggle,
  openLinksInAppInBackground: toggle,
  openLinksInAppModifierInverts: toggle,
  openLinksInAppPlacement: ['split', 'tab'],
  terminalLinkClickBehavior: ['actions', 'open', 'none'],
  terminalUrlMiddleClickBehavior: ['open', 'actions', 'none'],
  terminalThemeDark: ['default', ...terminalPaletteNames],
  terminalThemeLight: ['default', ...terminalPaletteNames],
  terminalUseSeparateLightTheme: enabled,
  terminalFontWeight: weights,
  terminalFontWeightBold: [700, 500, 600, 800, 900],
  terminalLigatures: ['auto', 'on', 'off'],
  terminalGpuAcceleration: ['auto', 'on', 'off'],
  terminalInlineImages: enabled,
  terminalLineHeight: [1.7, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 2],
  terminalBoldBrightColors: enabled,
  terminalMinimumContrastRatio: [1, 2, 3, 4.5, 7, 10, 15, 21],
  terminalPaddingX: [20, ...padding.filter((n) => n !== 20)],
  terminalPaddingY: [16, ...padding.filter((n) => n !== 16)],
  terminalBackgroundOpacity: [100, 95, 90, 85, 80, 75, 70, 65, 60, 55, 50, 45, 40, 35, 30, 25, 20, 15, 10, 5, 0],
  terminalCursorOpacity: [100, 95, 90, 85, 80, 75, 70, 65, 60, 55, 50, 45, 40, 35, 30, 25, 20, 15, 10, 5, 0],
  terminalActivePaneOpacity: opacity,
  terminalInactivePaneOpacity: opacity,
  terminalPaneOpacityTransitionMs: [0, 80, 140, 200, 300, 500],
  terminalDividerThicknessPx: [1, 2, 3, 4, 6, 8],
  terminalCopyTrimsGutter: enabled,
  terminalJISYenToBackslash: toggle,
  terminalTuiScrollSensitivity: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  terminalScrollSensitivity: [1, 0.5, 0.75, 1.15, 1.5, 2, 3, 4, 5],
  terminalFastScrollSensitivity: [5, 1, 2, 3, 4, 6, 8, 10, 15, 20],
  terminalScrollOnUserInput: enabled,
  terminalFocusFollowsMouse: toggle,
  terminalMouseHideWhileTyping: toggle,
  terminalMacOptionAsAlt: toggle,
  terminalRightClickToPaste: toggle,
  terminalClipboardOnSelect: toggle,
  editorThemeDark: ['default', 'light', 'dark'],
  editorThemeLight: ['default', 'light', 'dark'],
  editorFontFamily: ['default', 'terminal', 'JetBrains Mono', 'D2Coding', 'Menlo', 'Consolas'],
  editorFontSize: editorSizes,
  editorFontWeight: weights,
  editorLineHeight: [1.55, 1, 1.2, 1.4, 1.5, 1.6, 1.8, 2],
  editorLigatures: toggle,
  editorWordWrap: toggle,
  editorKeybindings: ['default', 'vim'],
  markdownDefaultViewMode: ['rich', 'source'],
  richMarkdownSpellcheckEnabled: enabled,
  editorMinimapEnabled: toggle,
  editorPreviewTabsEnabled: enabled,
  editorEndOfLine: ['auto', 'lf', 'crlf'],
  editorInsertFinalNewline: toggle,
  editorInlineBlame: toggle,
  editorFormatOnSave: toggle,
  editorAutoSave: toggle,
  diffDefaultView: ['inline', 'side-by-side'],
  editorAutoSaveDelayMs: [1000, 500, 1500, 2000, 3000, 5000, 10000],
  diffWordWrap: toggle,
  diffShowWhitespace: toggle,
  diffCollapseUnchangedRegions: enabled,
  nativeChatFontFamily: [
    'default',
    'terminal',
    'Inter',
    'Noto Sans KR',
    'system-ui',
    'Apple SD Gothic Neo',
    'Malgun Gothic',
    'JetBrains Mono',
    'D2Coding',
  ],
  nativeChatFontSize: [13, 11, 12, 14, 15, 16, 17, 18, 20, 22, 24],
  nativeChatCodeFontSize: [12, ...editorSizes.filter((n) => n !== 12)],
  nativeChatLineHeight: [1.54, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 2],
  nativeChatWidth: ['comfortable', 'wide', 'full'],
  nativeChatMatchTerminalInterface: toggle,
  nativeChatScrollToLatestOnSend: enabled,
  nativeChatComposerSpellcheck: enabled,
  nativeChatInlineVisuals: enabled,
} as const

export type PreferenceKey = keyof typeof PREFERENCE_OPTIONS
type Values = { [K in PreferenceKey]: (typeof PREFERENCE_OPTIONS)[K][number] }
export const preferenceKeys = Object.keys(PREFERENCE_OPTIONS) as PreferenceKey[]
export const PreferenceFields = Object.fromEntries(
  preferenceKeys.map((k) => [k, z.literal(PREFERENCE_OPTIONS[k])]),
) as unknown as { [K in PreferenceKey]: z.ZodType<Values[K]> }
export const DEFAULT_PREFERENCES = Object.fromEntries(
  preferenceKeys.map((k) => [k, PREFERENCE_OPTIONS[k][0]]),
) as Values
