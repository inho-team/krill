import type { HostPreference } from '@pitter/protocol'
import type { PreferenceKey } from '@pitter/protocol'
export const preferenceGroups = {
  terminal: {
    type: [
      'terminalFontWeight',
      'terminalFontWeightBold',
      'terminalLineHeight',
      'terminalBoldBrightColors',
      'terminalMinimumContrastRatio',
    ],
    panes: [
      'terminalPaddingX',
      'terminalPaddingY',
      'terminalActivePaneOpacity',
      'terminalInactivePaneOpacity',
      'terminalPaneOpacityTransitionMs',
      'terminalDividerThicknessPx',
    ],
    interaction: [
      'terminalScrollSensitivity',
      'terminalFastScrollSensitivity',
      'terminalScrollOnUserInput',
      'terminalFocusFollowsMouse',
      'terminalMouseHideWhileTyping',
      'terminalMacOptionAsAlt',
      'terminalRightClickToPaste',
      'terminalClipboardOnSelect',
    ],
  },
  conversation: {
    reading: [
      'nativeChatFontFamily',
      'nativeChatFontSize',
      'nativeChatCodeFontSize',
      'nativeChatLineHeight',
      'nativeChatWidth',
      'nativeChatMatchTerminalInterface',
    ],
    messages: ['nativeChatScrollToLatestOnSend', 'nativeChatComposerSpellcheck', 'nativeChatInlineVisuals'],
  },
  editor: {
    code: [
      'editorFontFamily',
      'editorFontSize',
      'editorFontWeight',
      'editorLineHeight',
      'editorLigatures',
      'editorWordWrap',
    ],
    save: ['editorAutoSave', 'editorAutoSaveDelayMs'],
  },
  review: { compare: ['diffWordWrap', 'diffShowWhitespace', 'diffCollapseUnchangedRegions'] },
} as const satisfies Record<string, Record<string, readonly PreferenceKey[]>>
export type PreferencePage = keyof typeof preferenceGroups
export type PreferenceGroup = { [K in PreferencePage]: keyof (typeof preferenceGroups)[K] }[PreferencePage]

export const hostGroups = {
  agents: [
    'agentSurface',
    'agentStatus',
    'subagentNavigation',
    'antigravityUpdates',
    'bots',
    'botFollowUps',
    'workerDepth',
    'releaseWorkers',
    'coordinatorApprovals',
    'shareArtifacts',
    'shareSkills',
    'switchAccounts',
    'shareHistory',
  ],
  chats: [
    'autoName',
    'antigravityNaming',
    'queueMessages',
    'autoContinue',
    'idleMinutes',
    'idleCompaction',
    'backgroundCompaction',
    'claudeArtifacts',
    'showCiResults',
  ],
  work: [
    'nestedWorkspaces',
    'refreshBase',
    'branchPrefix',
    'customPrefix',
    'compactCards',
    'cardDetails',
    'newCards',
    'cardsV2',
    'refreshReviews',
    'defaultTasks',
    'taskView',
    'separateLightTheme',
    'workspaceHistory',
  ],
  alerts: ['notifications', 'workComplete', 'needsInput', 'terminalBell', 'slackQuestions'],
} as const satisfies Record<string, readonly HostPreference[]>
