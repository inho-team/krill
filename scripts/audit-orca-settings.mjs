// 고정한 Orca 소스만 읽는다. 프로필이나 실행 중인 기기에는 접근하지 않는다.
import ts from 'typescript'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const clone = join(root, 'docs/references/orca')
const pinned = readFileSync(join(root, 'packages/orca-client/scripts/bundle.mjs'), 'utf8').match(
  /PINNED_ORCA_COMMIT = '([0-9a-f]+)'/,
)[1]
if (execFileSync('git', ['-C', clone, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== pinned)
  throw Error('Orca 고정 커밋을 확인하세요.')
const out = resolve(process.argv[2] ?? join(root, 'docs/analysis/orca-settings'))
mkdirSync(out, { recursive: true })
const ui = join(clone, 'src/renderer/src/components/settings')
const shared = join(clone, 'src/shared')
const files = readdirSync(ui, { recursive: true })
  .filter((f) => /\.tsx?$/.test(f) && !/[.](test|spec|fixture)[.]/.test(f))
  .sort()
const compact = (s) => s.replace(/\s+/g, ' ').trim()
const loc = (node) => {
  const file = node.getSourceFile()
  return (
    relative(clone, file.fileName).replace('src/renderer/src/components/settings/', '') +
    ':' +
    (file.getLineAndCharacterOfPosition(node.getStart()).line + 1)
  )
}
function save(name, header, rows) {
  if (!rows.length) throw Error(name)
  const text =
    [header, ...rows].map((row) => row.map((s) => compact(String(s ?? '')) || '—').join('\t')).join('\n') + '\n'
  const clean = text.replaceAll(clone + '/', '').replaceAll(clone.replaceAll('\\', '/') + '/', '')
  if (/\/(?:Users|home)\//.test(clean)) throw Error('개인 경로를 확인하세요: ' + name)
  writeFileSync(join(out, name + '.tsv'), clean)
  console.log(name, rows.length)
}
function walk(node, fn) {
  fn(node)
  ts.forEachChild(node, (n) => walk(n, fn))
}
function parse(file) {
  return ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
}
function label(node) {
  if (!node) return ''
  if (ts.isJsxExpression(node)) return label(node.expression)
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isCallExpression(node) && /^(?:t|translate)$/.test(node.expression.getText()) && node.arguments[1])
    return label(node.arguments[1])
  return compact(node.getText()).slice(0, 180)
}
// 설정 디렉터리 밖에서 관리하는 추천 서버와 가변 주소를 정적 데이터로 대조한다.
function catalogLiteral(n) {
  if (ts.isStringLiteralLike(n)) return n.text
  if (ts.isArrayLiteralExpression(n)) return n.elements.map(catalogLiteral)
  if (ts.isObjectLiteralExpression(n))
    return Object.fromEntries(n.properties.map((p) => [p.name.getText(), catalogLiteral(p.initializer)]))
  throw Error('추천 서버 정의를 확인하세요. ' + loc(n))
}
const catalogRows = []
for (const file of ['mcp-servers/mcp-server-catalog.ts', 'bots/bot-mcp-apps.ts']) {
  walk(parse(join(shared, file)), (node) => {
    if (!ts.isObjectLiteralExpression(node) || !node.properties.some((p) => p.name?.getText() === 'id')) return
    const app = catalogLiteral(node)
    const v = app.variable
    for (const choice of v?.choices ?? [null]) {
      const value = choice?.value ?? v?.default
      const url = v ? app.url.replace('{' + v.key + '}', value) : app.url
      const category = ['coding', 'docs', 'chat', 'monitoring'].includes(app.category) ? app.category : 'more'
      catalogRows.push([
        app.id,
        app.name,
        category,
        choice?.name ?? (v ? '자체 호스트 입력 가능' : ''),
        choice?.place,
        value === v?.default ? '기본' : '',
        url,
        app.headers ? '토큰' : app.signIn === 'browser' ? '브라우저' : '없음',
        loc(node),
      ])
    }
  })
}
save(
  'mcp-catalog',
  ['서버 ID', '서비스', '분류', '선택지', '지역', '기본값', '연결 주소', '인증 방식', '원본 위치'],
  catalogRows,
)
const defaults = new Map()
for (const name of ['global', 'native-chat', 'experimental', 'link-opening']) {
  const file = parse(join(shared, 'settings/default-' + name + '-settings.ts'))
  walk(file, (n) => {
    if (ts.isObjectLiteralExpression(n) && n.properties.length >= 5) {
      for (const p of n.properties)
        if (ts.isPropertyAssignment(p)) defaults.set(p.name.getText(), [compact(p.initializer.getText()), loc(p)])
    }
  })
}
for (const [file, fn, prefix] of [
  ['notifications/notification-settings-defaults.ts', 'getDefaultNotificationSettings', 'notifications.'],
  ['orca-profiles/constants.ts', 'getDefaultVoiceSettings', 'voice.'],
  ['orca-profiles/constants.ts', 'getDefaultSettings', ''],
]) {
  walk(parse(join(shared, file)), (decl) => {
    if (!ts.isFunctionDeclaration(decl) || decl.name?.getText() !== fn) return
    walk(decl, (n) => {
      if (!ts.isPropertyAssignment(n)) return
      const key = prefix + n.name.getText()
      if (prefix || defaults.get(key)?.[0].startsWith('args.'))
        defaults.set(key, [compact(n.initializer.getText()), loc(n)])
    })
  })
}
const sources = [
  'settings/global-settings-types.ts',
  'repository/repo-types.ts',
  'settings/host-owned-settings.ts',
  'rpc-contract/client-ui/client-settings-params.ts',
]
const program = ts.createProgram(
  sources.map((f) => join(shared, f)),
  {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    skipLibCheck: true,
    types: [],
    strict: true,
  },
)
const checker = program.getTypeChecker()
const fields = new Map()
for (const [i, name] of ['GlobalSettings', 'Repo'].entries()) {
  const file = program.getSourceFile(join(shared, sources[i]))
  const decl = file.statements.find((s) => s.name?.getText() === name)
  const type = checker.getTypeAtLocation(decl)
  function add(type, prefix, depth) {
    for (const sym of type.getProperties()) {
      const d = sym.valueDeclaration ?? sym.declarations?.[0]
      if (!d || !d.getSourceFile().fileName.startsWith(shared)) continue
      const key = prefix + sym.name
      const t = checker.getTypeOfSymbolAtLocation(sym, d)
      const value = checker.getNonNullableType(t)
      const typeText = checker.typeToString(t, d, ts.TypeFormatFlags.NoTruncation)
      fields.set(key, { key, name: sym.name, typeText, source: loc(d), refs: new Set() })
      if (
        depth < 3 &&
        !checker.isArrayType(value) &&
        !value.isUnion() &&
        value.flags & ts.TypeFlags.Object &&
        !value.getCallSignatures().length
      )
        add(value, key + '.', depth + 1)
    }
  }
  add(type, i ? 'repo.' : '', 0)
}
if (fields.size < 300) throw Error('설정 타입을 읽지 못했습니다.')
const rpc = new Map()
for (const file of sources.slice(2)) {
  walk(parse(join(shared, file)), (node) => {
    if (!ts.isPropertyAssignment(node)) return
    const p = node.parent
    if (
      !p.properties.some((x) =>
        ['branchPrefix', 'machineName', 'experimentalAccountSwitching'].includes(x.name?.getText()),
      )
    )
      return
    if (
      !ts.isCallExpression(p.parent) &&
      !ts.isSatisfiesExpression(p.parent) &&
      !(ts.isVariableDeclaration(p.parent) && p.parent.name.getText() === 'HOST_OWNED_SETTING_UPDATE_SHAPE')
    )
      return
    rpc.set(node.name.getText(), [compact(node.initializer.getText()), loc(node)])
  })
}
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
const search = [],
  controls = [],
  sites = []
for (const file of files) {
  const source = parse(join(ui, file))
  let count = 0
  walk(source, (n) => {
    if (ts.isIdentifier(n)) fields.get(n.text)?.refs.add(loc(n))
    if (ts.isObjectLiteralExpression(n)) {
      const a = new Map(n.properties.filter(ts.isPropertyAssignment).map((p) => [p.name.getText(), p.initializer]))
      if (a.has('title') && (a.has('keywords') || a.has('description') || file.includes('search'))) {
        search.push([
          file.split('/')[0],
          label(a.get('title')),
          label(a.get('description')),
          label(a.get('targetSectionId')),
          loc(n),
        ])
        count++
      }
    }
    if (!ts.isJsxOpeningElement(n) && !ts.isJsxSelfClosingElement(n)) return
    const kind = n.tagName.getText()
    if (
      !/^(SearchableSetting|Settings.*Row|.*Switch|.*Select|.*Input|.*Checkbox|.*Slider|.*Button|.*SegmentedControl|.*RadioGroup|.*MenuItem|SelectItem|button|input|select|textarea|option)$/.test(
        kind,
      )
    )
      return
    const attr = Object.fromEntries(
      n.attributes.properties.filter(ts.isJsxAttribute).map((x) => [x.name.getText(), label(x.initializer)]),
    )
    const parent = n.parent
    const text = ts.isJsxElement(parent)
      ? parent.children
          .map((c) => (ts.isJsxText(c) || ts.isJsxExpression(c) ? label(c) : ''))
          .join(' ')
          .trim()
      : ''
    const title = attr.title || attr.label || attr['aria-label'] || attr.placeholder || text
    const container = ts.isJsxElement(parent) ? parent : n
    const keys = [
      ...new Set([...container.getText().matchAll(/\b\w+\b/g)].map((m) => m[0]).filter((k) => fields.has(k))),
    ]
    const choices = [...container.getText().matchAll(/(?:\bvalue(?:=|:\s*))['"]([^'"]+)['"]/g)].map((m) => m[1])
    controls.push([
      file.split('/')[0],
      kind,
      title,
      attr.checked || attr.value || attr.defaultValue,
      keys.join(', '),
      [...new Set(choices)].join(', '),
      attr.disabled,
      loc(n),
    ])
    count++
  })
  sites.push([file, count])
}
save(
  'fields',
  [
    '키',
    'Pitter 대응 경로',
    '타입과 선택지',
    '초기값 또는 초기화 식',
    '선언',
    '초기화',
    'RPC 검증식',
    '설정 화면의 이름 참조 후보',
  ],
  [...fields.values()]
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map((f) => [
      f.key,
      ports.get(f.key)?.join(', '),
      f.typeText,
      defaults.get(f.key)?.[0],
      f.source,
      defaults.get(f.key)?.[1],
      rpc.get(f.key)?.[0],
      [...f.refs].join(', '),
    ]),
)
save(
  'controls',
  ['분류', '컨트롤', '표시명 또는 식', '현재값 식', '필드 후보', '선택지 리터럴', '비활성 조건', '위치'],
  controls,
)
save('search', ['분류', '검색명 또는 식', '설명 또는 식', '이동 대상', '위치'], search)
save(
  'rpc',
  ['키', '검증식', '위치'],
  [...rpc].map(([key, [schema, pos]]) => [key, schema, pos]),
)
save('files', ['파일', '검색 항목과 컨트롤 후보 수'], sites)

// 단축키 화면은 행을 동적으로 만든다. 실제 명령 카탈로그와 에이전트별 명령을 별도로 펼친다.
const shortcuts = []
const equivalents = JSON.parse(readFileSync(join(root, 'apps/web/src/settings/shortcut-map.json'), 'utf8'))
for (let i = 1; i <= 4; i++) {
  const src = parse(join(shared, 'keybindings/definitions-core-' + i + '.ts'))
  walk(src, (n) => {
    if (!ts.isObjectLiteralExpression(n)) return
    const a = Object.fromEntries(
      n.properties.filter(ts.isPropertyAssignment).map((p) => [p.name.getText(), p.initializer]),
    )
    if (!a.id || !a.defaultBindings) return
    const id = label(a.id)
    shortcuts.push([
      id,
      label(a.title),
      label(a.group),
      label(a.scope),
      compact(a.defaultBindings.getText()),
      equivalents[id],
      loc(n),
    ])
  })
}
walk(parse(join(shared, 'agent-launch/catalog/tui-agent-display-names.ts')), (n) => {
  if (!ts.isVariableDeclaration(n) || n.name.getText() !== 'TUI_AGENT_DISPLAY_NAMES') return
  for (const p of n.initializer.properties) {
    const id = label(p.name)
    shortcuts.push([
      'tab.newAgent.' + id,
      'New ' + label(p.initializer) + ' tab',
      'Agents',
      'tabs',
      '[]',
      'tab.newAgent.' + id,
      loc(p),
    ])
  }
})
save('shortcuts', ['명령', '이름', '그룹', '범위', '플랫폼별 기본 조합', 'Pitter 대응 명령', '위치'], shortcuts)

// 별도의 프로젝트 화면, 안내 화면과 고정 메뉴도 같은 목록에 남긴다.
const pageMembers = new Map()
walk(parse(join(ui, 'navigation/settings-pages.ts')), (n) => {
  if (!ts.isObjectLiteralExpression(n)) return
  const props = Object.fromEntries(
    n.properties.filter(ts.isPropertyAssignment).map((p) => [p.name.getText(), p.initializer]),
  )
  if (!props.members || !ts.isArrayLiteralExpression(props.members)) return
  for (const member of props.members.elements)
    pageMembers.set(label(member), [label(props.group), label(props.titleDefault), loc(member)])
})
const destinations = {
  general: [
    '일반, 데스크톱과 업데이트',
    '새 탭 메뉴의 항목 순서와 표시 여부, 앱 언어와 화면 표시, 절전 방지, 메뉴 막대와 업데이트 정책을 설정한다. 기본 작업 공간 정책은 일부만 제공한다.',
  ],
  'workspace-cleanup': [
    '워크스페이스 정리',
    '기기 기본값과 프로젝트별 규칙, 제외, 미리보기, 다음 실행 시각과 실행 기록을 제공한다. 즉시 삭제와 원격 프로젝트 예외는 남아 있다.',
  ],
  integrations: [
    '서비스 연동',
    'Linear, Jira, Bitbucket 연결 상태를 확인하고 등록된 워크스페이스와 사이트를 선택한다. 신규 로그인과 연결 해제는 남아 있다.',
  ],
  accounts: [
    '연결된 AI, AI 계정 전환, Orca 기기 설정',
    '사용량, 자동 전환, Claude와 Codex의 관리 계정 순서, 네 공급자의 전환 제외를 지원한다. 계정 추가와 인증은 남아 있다.',
  ],
  browser: [
    '브라우저 프로필, 브라우저와 링크',
    '격리 프로필을 프로젝트에 연결하고 채팅과 터미널의 웹 링크를 여는 방법과 브라우저 메모리 절약 시간을 선택한다. 쿠키 가져오기와 원격 라우팅은 남아 있다.',
  ],
  git: [
    'Git 및 리뷰, 프로젝트, Orca 기기 설정',
    '기기별 PR 댓글 봇 작성자를 추가하거나 해제한다. 무시 파일 표시, 변경 그룹 순서, 목록과 폴더 트리, 업스트림과의 비교를 설정한다. 파일 인코딩 48종과 자동 감지, 한 화면 비교, 좌우 비교, 양쪽 줄의 메모, 브랜치 접두사와 포크 동기화를 제공한다. 프로젝트별 소스 제어 AI와 PR 생성 기본값을 제공한다. 포크의 기본 브랜치를 확인 후 동기화한다. 프로젝트별 Git 작업 8종의 프롬프트와 인수를 편집하고 문구 생성 3종의 모델과 추론 강도를 지정한다. 기기에서 모델 목록을 조회하고 Git 패널에서 커밋 메시지 초안을 검토한다. 기기의 실행 작업 기본값 5종은 읽기 전용이다. 구조화된 인수 편집은 남아 있다.',
  ],
  tasks: [
    'Orca 기기 설정, 작업 필터',
    '표시할 작업 서비스, 기본 서비스, 시작 보기, 저장소와 Linear 팀을 지정한다. 현재 선택과 향후 항목 자동 포함을 구분한다.',
  ],
  appearance: [
    '일반, 글꼴, 채팅, 터미널, 편집기',
    '고정 워크트리의 표시 위치와 오른쪽 사이드바의 초기 상태를 설정한다. 앱 레일의 칸반 보드, 자동화, 플러그인과 폰 접속 버튼을 선택한다. 테마, 강조색과 영역별 글꼴을 선택하고 편집기에서 미리보기 탭, 코드 미니맵, 모드별 편집기 테마, Vim 키, 현재 줄의 Git 작성자, Markdown 기본 보기와 맞춤법 검사, 줄바꿈, 저장 시 자동 포맷을 설정한다. 포맷터 명령과 대상 패턴은 프로젝트별로 지정한다. 비교 화면은 원문을 사용한다. 글꼴은 기기별 저장과 기본값 복원을 지원한다. 사용자 테마 가져오기와 창 장식은 남아 있다.',
  ],
  chat: [
    '채팅, 일반, Orca 기기 설정',
    '답변 대비, 새 메시지 표시, 입력 중 Markdown 미리보기, 워크트리와 브랜치 표시, 전송 키, 대기열과 유휴 동작, 로그인 셸 환경 상속과 전달할 변수 목록을 설정한다. 터미널에서 대화 사본을 여는 버튼, 웹 링크 미리보기, 후속 질문 추천, 답변별 변경 파일과 새 PR 및 MR 표시를 따로 설정한다. 일반 Codex 채팅에서 고른 모델과 추론 강도를 기기에 저장할 수 있다. 새 채팅 권한은 에이전트별 적용값을 확인하고 구버전 기기에서는 공통 모드를 지정한다. PR 전체의 줄 수와 다른 브랜치의 제목은 제공하지 않는다.',
  ],
  input: [
    '일반, 키보드 단축키',
    '줄바꿈과 전송 키, 가운데 버튼으로 선택한 글 붙여넣기를 설정한다. 입력란과 코드 편집기에서 현재 창의 선택 내용을 사용한다.',
  ],
  'floating-workspace': [
    '플로팅 작업 공간',
    '패널 사용 여부, 버튼 위치와 시작할 작업 공간을 기기별로 저장한다. 터미널, 브라우저와 로그 탭을 전환하고 새 탭 메뉴의 순서와 표시 여부를 설정한다. 임의 폴더 선택은 남아 있다.',
  ],
  terminal: [
    '터미널',
    '합자, GPU 가속, SIXEL과 iTerm2 이미지, 내장 테마 31개, 사용자 테마, Ghostty와 Warp 색상 가져오기, 모드별 색상과 구분선, 커서와 배경 불투명도, 창 분할, 스크롤 기록 줄 수, 단어 구분 문자, 복사 여백, JIS 키보드, TUI 휠 감도와 포인터를 설정한다. Windows 일반 터미널의 기본 셸과 PowerShell 버전을 기기별로 선택한다. 지원하는 Pitter 데몬에서 macOS와 Linux의 등록 셸 및 실행 인수와 Windows WSL 배포판 이름을 지정한다.',
  ],
  'quick-commands': [
    '빠른 명령',
    '기기별 명령과 프롬프트를 검색, 추가, 수정, 삭제한다. 프로젝트별 적용 범위와 Enter 입력을 지정한다.',
  ],
  notifications: ['알림, Orca 기기 설정', 'Pitter 알림과 기기별 알림 조건을 설정한다. 개별 소리 설정은 남아 있다.'],
  'computer-use': ['데몬 · 원격', '화면 보기 권한을 관리한다. Orca의 자동화 권한과 범위가 다르다.'],
  'developer-permissions': [
    '개발자 권한',
    '컴퓨터 제어의 손쉬운 사용과 화면 기록 권한을 조회한다. 마이크, 카메라, 디스크, 네트워크와 권한 복구는 남아 있다.',
  ],
  privacy: [
    '개인정보와 진단',
    '연결 상태를 집계한 진단 파일을 검토, 저장, 폐기한다. Orca의 원격 통계 공유 제어와 지원팀 전송은 제공하지 않는다.',
  ],
  advanced: [
    '고급 설정',
    '로컬 데스크톱에서 HTTP/1.1 호환 모드와 프록시, 예외 호스트를 설정한다. 자격 증명과 터미널 자식 프로세스는 지원하지 않는다.',
  ],
  dev: ['개발자 도구', '개발 모드에서 알림 여섯 종류와 버튼을 미리 본다. 로그인 상태 시뮬레이션은 남아 있다.'],
  voice: [
    '음성 받아쓰기',
    '모델, 녹음 방식, 마이크, 마이크 시험과 인식, 무음 종료, 터미널 삽입 확인, OpenAI 키와 프로젝트 사전을 관리한다. Orca 개인 사전은 조회만 가능하며 추가 단어와 문장 정리는 브라우저별로 설정한다. 기기 인식 언어와 AI 정리 편집은 남아 있다.',
  ],
  shortcuts: [
    '키보드 단축키',
    'Pitter 명령 96개에 복수 조합을 지정한다. 편집기와 터미널의 검색, 분할 창 이동과 확대를 지원한다. Orca 단축키 파일을 미리 보고 가져올 수 있다. 에이전트 47종은 해당 기기에서 지원하고 활성화한 경우에 실행한다. 원본 명령별 대응은 shortcuts.tsv에서 확인한다.',
  ],
  stats: [
    '사용량과 비용, 연결된 AI',
    '기기 활동 통계, Claude, Codex, OpenCode, Muse의 기록 설정, 기간과 범위 필터, 일별 토큰, 모델과 프로젝트 내역, 최근 세션, 예상 비용, 요약과 이미지 복사를 제공한다. Grok 구독과 외부 게시 연동은 남아 있다.',
  ],
  ssh: [
    'SSH 호스트',
    '호스트를 추가, 편집, 제거하고 연결한다. 인증과 경유 설정, 런타임, 터미널 유지 시간, CLI 제어를 설정한다. 연결 상태와 재시도 횟수를 조회한다. 별도 접속 시험과 일괄 처리, SSH 설정 파일 동기화는 남아 있다.',
  ],
  experimental: ['Orca 기기 설정', '워크트리 카드와 Slack 질문 카드를 설정한다. 나머지 실험 기능은 남아 있다.'],
  plugins: [
    '플러그인',
    '시스템과 카탈로그를 관리하고 설치, 권한 검토, 재시작, 로그 조회, 업데이트와 삭제를 지원한다. 개발 폴더를 추가하고 다시 불러오거나 등록을 해제한다. 자동 업데이트 정책과 버전 복원은 남아 있다.',
  ],
  agents: [
    '에이전트 실행, Orca 기기 설정',
    'Claude 프롬프트 캐시의 예상 남은 시간을 사이드바에 표시하고 5분과 1시간 중 선택한다. Pitter 새 탭의 기본 실행 위치와 에이전트별 채팅 또는 터미널 선택을 저장한다. 기기별 기본 에이전트, 사용 여부, 권한, 실행 명령, 인수와 환경 변수를 설정한다. 에이전트 13종에서 모델을 지정하고 지원하는 추론 강도, 사고 모드, 빠른 모드와 서비스 등급을 선택한다.',
  ],
  'mcp-servers': [
    'MCP 서버',
    '서버 등록, 편집, 삭제, 로그인과 로컬 기기의 로그인 완료 자동 확인, 연결 검사, 에이전트에서 복사와 이동, 파일 관리 허용과 세션 재시작을 지원한다. 프로젝트와 에이전트별 범위 및 프로세스 공유를 설정한다. 추천 서버 21개, Datadog 사이트 7개, Intercom 지역 2개와 GitLab 자체 호스트를 지원한다.',
  ],
  orchestration: ['Orca 기기 설정', '워커 깊이, 해제와 승인 정책을 읽기 전용으로 제공한다.'],
  artifacts: ['Orca 기기 설정', '공유 여부를 읽기 전용으로 제공한다.'],
  'session-history': [
    'Orca 기기 설정',
    '삭제된 작업 공간의 Orca 대화와 CLI 기록 삭제를 각각 설정한다. 터미널 기록 범위는 읽기 전용이다.',
  ],
  'share-skills': ['Orca 기기 설정', '스킬 공유 여부를 읽기 전용으로 제공한다.'],
  'shared-links': [
    '공유 링크',
    '게시한 봇의 이름과 날짜를 확인하고 공유를 중지한다. 링크 복사와 스킬 공유 관리는 남아 있다.',
  ],
  automations: [
    '자동화',
    '일반과 자동화에서 사이드바 바로가기를 설정한다. 선택한 기기의 프로젝트에 반복 작업을 등록하고 일정 편집, 일시 중지, 재개, 실행 기록 조회와 중지한 일정 삭제를 지원한다. 봇과 이벤트 트리거 편집, 즉시 실행과 결과 원문 조회는 남아 있다.',
  ],
  bots: ['Orca 기기 설정', '봇 사용 여부와 후속 메시지 동작을 제공한다. 봇별 채널과 연결은 남아 있다.'],
  'orca-account': [
    'Orca 계정',
    '로그인 상태와 자격 증명 저장 방식을 보고 조직을 전환한다. 로그인과 로그아웃은 남아 있다.',
  ],
  linear: [
    'Orca 기기 설정, 서비스 연동, 작업 필터',
    '기본 작업 서비스, 연결된 워크스페이스와 팀 필터를 선택한다. 계정 연결은 Orca에서 진행한다.',
  ],
  'setup-guide': [
    '초기 설정 안내',
    '기본 에이전트, 프로젝트, 알림, 서비스 연동의 진행 상황과 설정 바로가기를 제공한다. 워크트리, 브라우저, 스킬과 설치 스크립트 안내는 남아 있다.',
  ],
  servers: ['데몬 · 원격', 'Pitter의 기기별 페어링과 연결 관리를 사용한다.'],
  mobile: [
    '모바일 연결',
    '폰 접속 버튼, QR 코드와 코드 복사, 등록 기기 조회와 해제, 폰 크기 유지와 즉시 또는 1분·5분·30분 뒤 복원을 지원한다. 연결 주소는 Pitter의 Tailscale과 Cloudflare 중 선택한다. Orca 릴레이와 임의 주소 입력은 지원하지 않는다.',
  ],
  'mobile-emulator': [
    '모바일 에뮬레이터',
    'simctl, serve-sim, Android SDK와 가상 기기의 준비 상태를 확인한다. 컴퓨터별 새 탭 사용 여부, 최근 기기, 매번 선택, 특정 기기 지정을 지원한다. Android SDK 경로 변경과 클립보드 동기화는 남아 있다.',
  ],
  'project-settings': [
    '프로젝트',
    '기기와 그룹별 프로젝트를 선택하고 아이콘과 배지 색상을 설정한다. 워크트리 기준 브랜치, 폴더, 복제 또는 연결 경로와 받아쓰기 사전을 편집한다. 로컬 훅 편집과 새 워크트리의 준비 명령 검토를 지원한다.',
  ],
  repo: [
    '프로젝트',
    'PR 기본값, 브라우저 프로필, 자동 정리 예외, 로컬 준비·보관 명령과 출처, 실행 정책을 설정한다. GitHub 계정과 기본 Jira 프로젝트를 선택하고 업스트림을 조회해 포크를 동기화한다. 공유 명령 승인 관리와 비밀 값은 남아 있다.',
  ],
}
const routes = []
walk(parse(join(ui, 'navigation/settings-navigation-types.ts')), (n) => {
  if (!ts.isVariableDeclaration(n) || n.name.getText() !== 'SETTINGS_NAV_TARGETS') return
  for (const item of n.initializer.expression.elements) {
    const id = label(item)
    if (!Object.hasOwn(destinations, id)) throw Error('이동 대상 확인 필요 ' + id)
    const [group, page, line] = pageMembers.get(id) ?? []
    routes.push([group, page, id, ...destinations[id], line, loc(item)])
  }
})
save(
  'navigation',
  ['그룹', '페이지', '이동 대상', 'Pitter 대응 화면', '제공 범위와 남은 작업', '페이지 정의', '이동 대상 정의'],
  routes,
)
