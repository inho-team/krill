import { destinations } from './orca-settings-destinations.mjs'
import { mappedFields } from './orca-settings-ports.mjs'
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
const ports = mappedFields({ root, fields, parse, walk, label })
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
