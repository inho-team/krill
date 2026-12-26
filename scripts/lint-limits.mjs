// Blocks only new violations of the file length and function complexity limits (.oxlintrc.limits.json).
// Existing violations are listed in lint-limits.json; after fixing one, remove its line with --prune. --prune never
// adds lines.
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const knownPath = join(root, 'scripts/lint-limits.json')
const known = JSON.parse(readFileSync(knownPath, 'utf8'))
const { ignorePatterns } = JSON.parse(readFileSync(join(root, '.oxlintrc.json'), 'utf8'))

const oxlint = join(dirname(createRequire(import.meta.url).resolve('oxlint/package.json')), 'bin/oxlint')
const args = ['-c', '.oxlintrc.limits.json', '--format=json', ...ignorePatterns.flatMap((p) => ['--ignore-pattern', p])]
const run = spawnSync(process.execPath, [oxlint, ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
if (run.error) throw run.error
let report
try {
  report = JSON.parse(run.stdout)
} catch {
  throw new Error(`Could not read the oxlint output: ${run.stderr || run.stdout}`)
}
// If a bad config made it look at no files, do not count that as a pass.
if (!report.number_of_files) throw new Error('oxlint checked no files')

const found = report.diagnostics.map((d) => {
  const file = d.filename.replaceAll('\\', '/')
  if (d.code === 'eslint(max-lines)') return { key: `${file} max-lines`, message: d.message }
  const name = /^(.*) has a complexity of \d+/.exec(d.message)?.[1]
  if (d.code !== 'eslint(complexity)' || !name) throw new Error(`Unknown oxlint result: ${d.code} ${d.message}`)
  return { key: `${file} complexity ${name}`, message: `line ${d.labels[0]?.span.line}: ${d.message}` }
})

// Unnamed functions can produce the same key several times in one file, so the counts must match too.
const left = [...known]
const added = found.filter(({ key }) => {
  const i = left.indexOf(key)
  if (i < 0) return true
  left.splice(i, 1)
  return false
})

if (added.length) {
  console.error('New violations of the limits. Split the file or function.')
  for (const a of added) console.error(`  ${JSON.stringify(a.key)}\n    ${a.message}`)
  console.error('If you only renamed a file or function, edit its line in scripts/lint-limits.json.')
}
if (left.length && process.argv.includes('--prune')) {
  for (const key of left) known.splice(known.indexOf(key), 1)
  writeFileSync(knownPath, `${JSON.stringify(known, null, 2)}\n`)
  console.log(`Removed ${left.length} exceptions.`)
} else if (left.length) {
  console.error('Some exceptions no longer exceed the limits. Remove them with node scripts/lint-limits.mjs --prune.')
  for (const key of left) console.error(`  ${key}`)
}
if (added.length || (left.length && !process.argv.includes('--prune'))) process.exit(1)
