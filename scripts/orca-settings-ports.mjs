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
    port(key, '로컬 데스크톱과 업데이트', key)
  port('devPluginPaths', '기기별 개발 폴더 등록, 다시 불러오기와 등록 해제', 'plugins.devLoad / plugins.devUnload')
  port('disabledPlugins', '관리되지 않는 플러그인별 사용 여부', 'plugins.setEnabled')
  port(
    'pluginFileTypeSuggestions',
    '브라우저에서 기기별 저장, 공식 목록을 불러온 창에서만 추천',
    'plugin-suggestions.ts',
  )
  port('pluginDismissedFileTypes', '브라우저에서 기기별 확장자 숨기기와 복원', 'plugin-suggestions.ts')
  port('pluginSystemEnabled', 'Orca 기기', 'plugins.setSystemEnabled')
  port('keepComputerAwakeWhileAgentsRun', '로컬 데스크톱과 업데이트', 'computerAwakeMode / agents')
  port('minimizeToTrayOnClose', '데스크톱 / Windows 앱 메뉴 및 Linux 설정', 'minimizeToTrayOnClose')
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
          port(field, field.endsWith('.bold') ? 'Pitter 가져오기 및 보존' : 'Pitter', field)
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
        port('nativeChatSessionOptions', '일반 Codex 채팅의 모델과 추론 강도 저장', key)
        continue
      }
      if (key === 'appFontSize') continue // Pitter의 인터페이스 기본 크기는 Orca의 배율과 적용 범위가 다르다.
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
        scope === 'desktop' ? 'Orca 읽기 전용' : 'Orca 기기별',
        node.name.getText(),
      )
    })
  })
  projectFields(port)
  port('providerAccountOrder', 'Orca 기기별', 'AI 계정 전환 / Claude, Codex')
  port('pausedAccounts', 'Orca 기기별', 'AI 계정 전환 / Claude, Codex, OpenCode, Devin')
  for (const key of ['newTabMenuLayout', 'floatingTerminalNewTabMenuLayout'])
    for (const suffix of ['', '.order', '.hidden'])
      port(key + suffix, key === 'newTabMenuLayout' ? 'Pitter 새 탭 메뉴' : '기기별 플로팅 새 탭 메뉴', key + suffix)
  for (const key of ['floatingTerminalEnabled', 'floatingTerminalTriggerLocation', 'floatingTerminalCwd'])
    port(key, 'Pitter 플로팅 작업 공간', key === 'floatingTerminalCwd' ? '등록된 작업 공간' : key)
  for (const key of ['electronHttp1CompatibilityMode', 'httpProxyUrl', 'httpProxyBypassRules'])
    port(key, 'Pitter 데스크톱', key)
  port('terminalQuickCommands', 'Orca 빠른 명령', 'quick')
  port('voice.enabled', '기기 받아쓰기 켜기와 끄기', 'speech.manage')
  port('voice.dictationMode', '자동, 토글, 누르는 동안 녹음', 'speech.manage')
  port('voice.dictationHoldToRecord', '자동 모드에서 300ms 이상 누르기', 'speech.manage')
  port('voice.microphoneDeviceId', '브라우저별 마이크 선택, 10초 시험 녹음과 재생', 'inputPreferences')
  port('voice.microphoneDeviceLabel', '브라우저별 마이크 이름', 'inputPreferences')
  port('voice.stopAfterSilenceSeconds', '기기 기본값 또는 브라우저별 무음 종료', 'inputPreferences')
  port('voice.dictationTerms', 'Orca 개인 사전 조회, 브라우저별 추가 사전과 프로젝트 사전 편집', 'VoiceVocabulary')
  port('voice.removeFillerWords', '기기 상태 표시와 브라우저별 추가 제거', 'createSpellingPass')
  port('voice.openAiApiKeyConfigured', '기기 키 확인, 검증 저장과 삭제', 'speech.manage')
  port('voice.terminalConfirmBeforeInsert', '데스크톱 터미널에서 받아쓴 글 검토와 편집', 'inputPreferences')
  port('voice.sttModel', 'Orca 받아쓰기', 'speech.use')
  for (const key of ports.keys()) if (!fields.has(key)) console.warn('저장 필드 확인 필요', key)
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
    port('repo.' + (key === 'setupAgentStartupPolicy' ? 'hookSettings.' : '') + key, 'Orca 프로젝트별', key)
  for (const key of ['customSources', 'sourcePreferences.builtIn', 'sourcePreferences.custom'])
    port('worktreeVisibilityDefaults.' + key, '프로젝트 > 기기 표시 규칙', key)
  for (const key of [
    'customWorktreeVisibilitySources',
    'worktreeVisibilitySourcePreferences.builtIn',
    'worktreeVisibilitySourcePreferences.custom',
  ])
    port('repo.' + key, '프로젝트 > 프로젝트 표시 규칙', key)
  port(
    'repo.externalWorktreeDiscoverySuppressedAt',
    '프로젝트 > 외부 워크트리 표시 시 해제',
    'externalWorktreeVisibility',
  )
  for (const key of ['projectGroupId', 'projectGroupOrder'])
    port('repo.' + key, '프로젝트 > 그룹과 그룹 내 순서 조회', key)
  for (const key of ['ghAccount', 'ghAccount.host', 'ghAccount.user', 'defaultJiraProject'])
    port('repo.' + key, '프로젝트 > GitHub와 Jira 연결', key)
  for (const key of ['upstream', 'upstream.host', 'upstream.owner', 'upstream.repo'])
    port('repo.' + key, '프로젝트 > 업스트림 조회 및 포크 동기화', key)
  for (const key of ['setupRunPolicy', 'commandSourcePolicy', 'scripts.setup', 'scripts.archive'])
    port('repo.hookSettings.' + key, '프로젝트 > 워크스페이스 훅', key)
  for (const key of ['defaultRepoSelection', 'defaultLinearTeamSelection']) port(key, '작업 필터', key)
  port('nativeChatProviders', 'Pitter 새 탭 > 에이전트별 실행 위치', 'nativeChatProviders')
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
    port(key, 'Orca 에이전트별', key)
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
    port('workspaceCleanupPolicy.' + name, 'Orca 자동 정리', name)
  port(
    'repo.sourceControlAi.actionOverrides',
    'Orca 프로젝트별',
    'Git 작업 8종 / 에이전트, 입력 템플릿, 실행 인수와 실행 위치',
  )
  port('repo.sourceControlAi.modelOverridesByOperation', 'Orca 프로젝트별', 'Git 문구 생성 3종 / 모델 및 추론 강도')
  port('repo.sourceControlAi.instructionsByOperation', 'Orca 프로젝트별', '이전 지침 읽기 및 프롬프트로 전환')
  port('sourceControlAi.enabled', 'Orca 기기별', 'Git 및 리뷰 / 소스 제어 AI 사용 여부 읽기')
  port('sourceControlAi.actions', 'Orca 기기별', 'Git 및 리뷰 / 실행 작업 5종의 기본값 읽기')
  port('repo.sourceControlAi.enabled', 'Orca 프로젝트별', 'sourceControlAiEnabled')
  for (const key of ['draft', 'useTemplate', 'generateDetailsOnOpen', 'openAfterCreate'])
    port('repo.sourceControlAi.prCreationDefaults.' + key, 'Orca 프로젝트별', key)
}
