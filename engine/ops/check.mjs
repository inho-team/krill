// Engine checks: format, lint, tests, layer rules. Run by `pnpm check:engine` (on the local Mac and in CI on macOS and
// Windows).
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('..', import.meta.url))

function cargo(args, capture = false) {
  const r = spawnSync('cargo', args, {
    cwd,
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8',
  })
  if (r.error) throw r.error
  if (r.status !== 0) process.exit(r.status ?? 1)
  return r.stdout
}

cargo(['fmt', '--all', '--check'])
cargo(['clippy', '--workspace', '--all-targets', '--locked', '--', '-D', 'warnings'])
cargo(['test', '--workspace', '--locked'])

// Layer rules (ARCHITECTURE.md). On a violation, show which crate used what and stop.
const PREFIX = 'pitter-trade-'
/** Workspace crates each crate may use. '*' means no limit; a function decides by name. */
const ALLOWED = {
  error: [],
  core: ['error'],
  cli: '*',
}
/** For crates not in the table. venue-* crates do not use each other, and script and backtest do not use venue-*. */
function allowedByPattern(name, dep) {
  if (name.startsWith('venue-') && dep.startsWith('venue-') && dep !== 'venue') return false
  if ((name === 'script' || name === 'backtest') && dep.startsWith('venue')) return false
  return true
}

const meta = JSON.parse(cargo(['metadata', '--format-version', '1', '--no-deps', '--locked'], true))
const members = new Set(meta.packages.map((p) => p.name))
const broken = []
for (const p of meta.packages) {
  if (!p.name.startsWith(PREFIX)) broken.push(`${p.name}: crate names start with ${PREFIX}`)
  const name = p.name.slice(PREFIX.length)
  const rule = ALLOWED[name]
  for (const d of p.dependencies) {
    if (!members.has(d.name)) continue
    const dep = d.name.slice(PREFIX.length)
    const ok = rule === '*' ? true : rule ? rule.includes(dep) : allowedByPattern(name, dep)
    if (!ok) broken.push(`${p.name} → ${d.name}: breaks the layer rules`)
  }
}
if (broken.length) {
  console.error(`Layer rule violations\n  ${broken.join('\n  ')}`)
  process.exit(1)
}
console.log(`Layer rules passed (${meta.packages.length} crates)`)
