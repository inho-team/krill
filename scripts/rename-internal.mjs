// Renames names used only inside the code from krill to pitter. Running it again gives the same result.
// On a branch that split off before this change, run `node scripts/rename-internal.mjs` and commit first, then merge
// main.
// Names shared with installed copies, other devices or stored data (the krill command, krill-* skills, KRILL_*,
// x-krill-*,
// dev.krill.*, data folders, krill Screen) are not changed.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const RULES = [
  [/@krill\//g, '@pitter/'],
  [/window\.krill\b/g, 'window.pitter'],
  // The Swift screen module (KrillScreenCore) is renamed together with the app name.
  [/Krill(?!ScreenCore)(?=[A-Z][a-z])/g, 'Pitter'],
  [/(?<=[a-z])Krill\b/g, 'Pitter'],
  [/krill(?=[A-Z][a-z])/g, 'pitter'],
  [/--krill-accent/g, '--pitter-accent'],
  // The shape tests use to read from window.
  [/\{ krill: \{ sessionToken/g, '{ pitter: { sessionToken'],
  [/\{ krill\?: (?=unknown|Record|\{)/g, '{ pitter?: '],
  [/(?<=[)}>])\.krill\b/g, '.pitter'],
  // Names shared between the desktop app's main and preload.
  [/(['"`])krill:(?=(?:command|caffeinate|remote|notify|browser|token)\b)/g, '$1pitter:'],
  [/(['"`])(--)?krill-(remote|version)(?==|')/g, '$1$2pitter-$3'],
]
const SKIP =
  /^(docs|spikes)\/|^packages\/screen-mac\/|^pnpm-lock\.yaml$|^scripts\/rename-internal\.mjs$|^apps\/web\/(src\/bridge|test\/bridge\.test)\.ts$/
const TEXT = /\.(ts|tsx|mts|cts|js|mjs|cjs|json|ya?ml|html|css|md|toml|sh|ps1)$/

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
})
let changed = 0
for (const file of files.split('\0')) {
  if (!file || SKIP.test(file) || !TEXT.test(file) || !existsSync(file)) continue
  const before = readFileSync(file, 'utf8')
  let after = RULES.reduce((s, [from, to]) => s.replace(from, to), before)
  if (file === 'package.json') after = after.replace('"name": "krill"', '"name": "pitter"')
  if (after === before) continue
  writeFileSync(file, after)
  changed++
}
console.log(`Changed ${changed} files.`)
