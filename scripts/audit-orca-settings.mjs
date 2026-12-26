import { destinations } from './orca-settings-destinations.mjs'
import { mappedFields } from './orca-settings-ports.mjs'
// Reads only the pinned Orca source. Does not access profiles or running devices.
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
  throw Error('Check the pinned Orca commit.')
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
  if (/\/(?:Users|home)\//.test(clean)) throw Error('Check for personal paths: ' + name)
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
// Checks recommended servers and variable addresses, which are managed outside the settings directory, as static data.
function catalogLiteral(n) {
  if (ts.isStringLiteralLike(n)) return n.text
  if (ts.isArrayLiteralExpression(n)) return n.elements.map(catalogLiteral)
  if (ts.isObjectLiteralExpression(n))
    return Object.fromEntries(n.properties.map((p) => [p.name.getText(), catalogLiteral(p.initializer)]))
  throw Error('Check the recommended server definition. ' + loc(n))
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
        choice?.name ?? (v ? 'Self-hosted address allowed' : ''),
        choice?.place,
        value === v?.default ? 'Default' : '',
        url,
        app.headers ? 'Token' : app.signIn === 'browser' ? 'Browser' : 'None',
        loc(node),
      ])
    }
  })
}
save(
  'mcp-catalog',
  ['Server ID', 'Service', 'Category', 'Choice', 'Region', 'Default', 'Address', 'Authentication', 'Source location'],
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
if (fields.size < 300) throw Error('Could not read the settings types.')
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
    'Key',
    'Pitter equivalent',
    'Type and choices',
    'Initial value or initializer',
    'Declaration',
    'Initialization',
    'RPC schema',
    'Possible name references in the settings screen',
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
  [
    'Category',
    'Control',
    'Label or expression',
    'Current value expression',
    'Possible fields',
    'Choice literals',
    'Disabled condition',
    'Location',
  ],
  controls,
)
save('search', ['Category', 'Search title or expression', 'Description or expression', 'Target', 'Location'], search)
save(
  'rpc',
  ['Key', 'Schema', 'Location'],
  [...rpc].map(([key, [schema, pos]]) => [key, schema, pos]),
)
save('files', ['File', 'Number of search entries and possible controls'], sites)

// The shortcuts screen builds its rows dynamically. Expand the real command catalog and the per-agent commands
// separately.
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
save(
  'shortcuts',
  ['Command', 'Name', 'Group', 'Scope', 'Default bindings by platform', 'Pitter equivalent command', 'Location'],
  shortcuts,
)

// Keep the separate project screen, guide screens and fixed menus in the same list too.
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
    if (!Object.hasOwn(destinations, id)) throw Error('Check the target ' + id)
    const [group, page, line] = pageMembers.get(id) ?? []
    routes.push([group, page, id, ...destinations[id], line, loc(item)])
  }
})
save(
  'navigation',
  [
    'Group',
    'Page',
    'Target',
    'Pitter equivalent screen',
    'What is provided and what remains',
    'Page definition',
    'Target definition',
  ],
  routes,
)
