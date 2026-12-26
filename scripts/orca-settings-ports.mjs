import ts from 'typescript'
import { join } from 'node:path'
export function mappedFields({ root, fields, parse, walk, label }) {
  const ports = new Map()
  function port(source, via, name) {
    ports.set(source, [...(ports.get(source) ?? []), via + ' / ' + name])
  }
  for (const [source, key] of Object.entries({
    theme: 'theme',
    uiLanguage: 'lang',
    terminalFontFamily: 'terminalFont',
    terminalFontSize: 'terminalSize',
    terminalDefaultShell: 'terminalShell.posix.file',
    terminalDefaultShellArgs: 'terminalShell.posix.args',
    terminalWindowsWslDistro: 'terminalShell.wslDistro',
    terminalWindowsShell: 'terminalShell',
    terminalWindowsPowerShellImplementation: 'terminalShell',
    terminalWordSeparator: 'terminalWordSeparator',
    terminalCursorBlink: 'cursorBlink',
    terminalCursorStyle: 'cursorStyle',
    leftSidebarAppearanceMode: 'leftSidebarAppearanceMode',
    leftSidebarTintColor: 'leftSidebarTintColor',
    leftSidebarTintOpacity: 'leftSidebarTintOpacity',
    showTitlebarAppName: 'showTitlebarAppName',
    reduceVisualEffects: 'reduceVisualEffects',
    checkAgentCliUpdates: 'checkAgentCliUpdates',
    terminalShortcutPolicy: 'terminalShortcutPolicy',
    mobileEmulatorEnabled: 'emulatorByHost.enabled',
    mobileEmulatorOpeningMode: 'emulatorByHost.mode',
    mobileEmulatorDefaultDeviceUdid: 'emulatorByHost.fixed',
    mobileEmulatorRecentDevices: 'emulatorByHost.recent',
    mobileAutoRestoreFitMs: 'remote.keepPhoneSize + remote.restoreMinutes',
    appRailAutoHide: 'appRailAutoHide',
    ctrlTabOrderMode: 'ctrlTabOrderMode',
    terminalScrollbackRows: 'scrollback',
    keybindings: 'bindings',
  }))
    port(source, 'Pitter', key)
  for (const key of ['computerAwakeMode', 'keepScreenOn', 'showMenuBarIcon', 'automaticUpdateMode', 'updateDelayDays'])
    port(key, 'Local desktop and updates', key)
  port(
    'devPluginPaths',
    'Add, reload and unregister development folders per device',
    'plugins.devLoad / plugins.devUnload',
  )
  port('disabledPlugins', 'Whether each unmanaged plugin is used', 'plugins.setEnabled')
  port(
    'pluginFileTypeSuggestions',
    'Saved per device in the browser, suggested only in the window that loaded the official list',
    'plugin-suggestions.ts',
  )
  port('pluginDismissedFileTypes', 'Hide and restore extensions per device in the browser', 'plugin-suggestions.ts')
  port('pluginSystemEnabled', 'Orca device', 'plugins.setSystemEnabled')
  port('keepComputerAwakeWhileAgentsRun', 'Local desktop and updates', 'computerAwakeMode / agents')
  port('minimizeToTrayOnClose', 'Desktop / Windows app menu and Linux settings', 'minimizeToTrayOnClose')
  for (const key of [
    'terminalCustomThemes',
    'terminalDividerColorDark',
    'terminalDividerColorLight',
    'terminalColorOverrides',
    'terminalColorOverridesLight',
  ]) {
    port(key, 'Pitter', key)
    if (key.startsWith('terminalColorOverrides'))
      for (const field of fields.keys())
        if (field.startsWith(key + '.'))
          port(field, field.endsWith('.bold') ? 'Pitter import and preserve' : 'Pitter', field)
  }
  walk(parse(join(root, 'packages/protocol/src/preferences.ts')), (n) => {
    if (!ts.isVariableDeclaration(n) || n.name.getText() !== 'PREFERENCE_OPTIONS') return
    for (const p of n.initializer.expression.properties) {
      const key = p.name.getText()
      if (key === 'pinnedWorktreePlacement') {
        port('showPinnedWorktreesInGroups', 'Pitter', key)
        continue
      }
      if (key === 'rememberCodexChatPicks') {
        port('nativeChatSessionOptions', 'Save the model and reasoning effort of regular Codex chats', key)
        continue
      }
      if (key === 'appFontSize') continue // The Pitter base interface size and the Orca scale apply to different areas.
      const nested = key.replace(/^nativeChat([A-Z])/, (_, c) => 'nativeChatAppearance.' + c.toLowerCase())
      port(fields.has(key) ? key : nested, 'Pitter', key)
    }
  })
  walk(parse(join(root, 'packages/orca-client/src/host-preferences.ts')), (n) => {
    if (!ts.isVariableDeclaration(n) || n.name.getText() !== 'fields') return
    walk(n, (node) => {
      if (!ts.isPropertyAssignment(node) || !ts.isArrayLiteralExpression(node.initializer)) return
      const [key, scope] = node.initializer.elements.map(label)
      port(
        (scope === 'notification' ? 'notifications.' : '') + key,
        scope === 'desktop' ? 'Orca read-only' : 'Orca per device',
        node.name.getText(),
      )
    })
  })
  projectFields(port)
  port('providerAccountOrder', 'Orca per device', 'AI account switching / Claude, Codex')
  port('pausedAccounts', 'Orca per device', 'AI account switching / Claude, Codex, OpenCode, Devin')
  for (const key of ['newTabMenuLayout', 'floatingTerminalNewTabMenuLayout'])
    for (const suffix of ['', '.order', '.hidden'])
      port(
        key + suffix,
        key === 'newTabMenuLayout' ? 'Pitter new tab menu' : 'Floating new tab menu per device',
        key + suffix,
      )
  for (const key of ['floatingTerminalEnabled', 'floatingTerminalTriggerLocation', 'floatingTerminalCwd'])
    port(key, 'Pitter floating workspace', key === 'floatingTerminalCwd' ? 'Registered workspaces' : key)
  for (const key of ['electronHttp1CompatibilityMode', 'httpProxyUrl', 'httpProxyBypassRules'])
    port(key, 'Pitter desktop', key)
  port('terminalQuickCommands', 'Orca Quick Commands', 'quick')
  port('voice.enabled', 'Turn device dictation on and off', 'speech.manage')
  port('voice.dictationMode', 'Automatic, toggle, record while held', 'speech.manage')
  port('voice.dictationHoldToRecord', 'Hold for 300ms or longer in automatic mode', 'speech.manage')
  port(
    'voice.microphoneDeviceId',
    'Microphone selection per browser, 10-second test recording and playback',
    'inputPreferences',
  )
  port('voice.microphoneDeviceLabel', 'Microphone name per browser', 'inputPreferences')
  port('voice.stopAfterSilenceSeconds', 'Device default or stop on silence per browser', 'inputPreferences')
  port(
    'voice.dictationTerms',
    'View the Orca personal dictionary, edit the extra dictionary per browser and the project dictionary',
    'VoiceVocabulary',
  )
  port('voice.removeFillerWords', 'Show the device status and extra removal per browser', 'createSpellingPass')
  port(
    'voice.openAiApiKeyConfigured',
    'Check the device key, save it after verification and delete it',
    'speech.manage',
  )
  port('voice.terminalConfirmBeforeInsert', 'Review and edit dictated text in desktop terminals', 'inputPreferences')
  port('voice.sttModel', 'Orca dictation', 'speech.use')
  for (const key of ports.keys()) if (!fields.has(key)) console.warn('Check the stored field', key)
  return ports
}

function projectFields(port) {
  for (const key of [
    'displayName',
    'repoIcon',
    'badgeColor',
    'setupAgentStartupPolicy',
    'issueSourcePreference',
    'forkSyncMode',
    'externalWorktreeVisibility',
    'agentWorktreeVisibility',
    'browserProfileId',
    'dictationTerms',
    'worktreeBaseRef',
    'worktreeBasePath',
    'symlinkPaths',
    'editorFormatter',
    'workspaceCleanupPolicy',
  ])
    port('repo.' + (key === 'setupAgentStartupPolicy' ? 'hookSettings.' : '') + key, 'Orca per project', key)
  for (const key of ['customSources', 'sourcePreferences.builtIn', 'sourcePreferences.custom'])
    port('worktreeVisibilityDefaults.' + key, 'Projects > Device visibility rules', key)
  for (const key of [
    'customWorktreeVisibilitySources',
    'worktreeVisibilitySourcePreferences.builtIn',
    'worktreeVisibilitySourcePreferences.custom',
  ])
    port('repo.' + key, 'Projects > Project visibility rules', key)
  port(
    'repo.externalWorktreeDiscoverySuppressedAt',
    'Projects > Cleared when external worktrees are shown',
    'externalWorktreeVisibility',
  )
  for (const key of ['projectGroupId', 'projectGroupOrder'])
    port('repo.' + key, 'Projects > View the group and order within the group', key)
  for (const key of ['ghAccount', 'ghAccount.host', 'ghAccount.user', 'defaultJiraProject'])
    port('repo.' + key, 'Projects > GitHub and Jira connection', key)
  for (const key of ['upstream', 'upstream.host', 'upstream.owner', 'upstream.repo'])
    port('repo.' + key, 'Projects > Upstream lookup and fork sync', key)
  for (const key of ['setupRunPolicy', 'commandSourcePolicy', 'scripts.setup', 'scripts.archive'])
    port('repo.hookSettings.' + key, 'Projects > Workspace hooks', key)
  for (const key of ['defaultRepoSelection', 'defaultLinearTeamSelection']) port(key, 'Task filters', key)
  port('nativeChatProviders', 'Pitter new tab > Launch location per agent', 'nativeChatProviders')
  for (const key of [
    'defaultTuiAgent',
    'disabledTuiAgents',
    'agentLaunchChoices',
    'nativeChatPermissionMode',
    'agentPermissionDefault',
    'agentPermissionOverrides',
    'agentCmdOverrides',
    'agentDefaultArgs',
    'agentDefaultEnv',
  ])
    port(key, 'Orca per agent', key)
  for (const name of [
    'botWorkspaces.enabled',
    'merged.enabled',
    'unchanged.enabled',
    'unchanged.afterDays',
    'inactive.enabled',
    'inactive.afterDays',
    'automationRuns.enabled',
    'orchestrationWorkers.enabled',
    'keepWhen',
  ])
    port('workspaceCleanupPolicy.' + name, 'Orca automatic cleanup', name)
  port(
    'repo.sourceControlAi.actionOverrides',
    'Orca per project',
    '8 Git actions / agent, input template, launch arguments and launch location',
  )
  port(
    'repo.sourceControlAi.modelOverridesByOperation',
    'Orca per project',
    '3 kinds of Git text generation / model and reasoning effort',
  )
  port(
    'repo.sourceControlAi.instructionsByOperation',
    'Orca per project',
    'Read old instructions and convert them to prompts',
  )
  port('sourceControlAi.enabled', 'Orca per device', 'Git & review / read whether source control AI is used')
  port('sourceControlAi.actions', 'Orca per device', 'Git & review / read the defaults of 5 run actions')
  port('repo.sourceControlAi.enabled', 'Orca per project', 'sourceControlAiEnabled')
  for (const key of ['draft', 'useTemplate', 'generateDetailsOnOpen', 'openAfterCreate'])
    port('repo.sourceControlAi.prCreationDefaults.' + key, 'Orca per project', key)
}
