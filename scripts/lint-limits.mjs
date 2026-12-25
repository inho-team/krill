// 파일 길이와 함수 복잡도의 상한(.oxlintrc.limits.json)을 새로 넘는 것만 막는다.
// 이미 넘던 것은 lint-limits.json에 적어 두고, 고치면 --prune으로 그 줄을 지운다. --prune은 줄을 더하지 않는다.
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
  throw new Error(`oxlint 출력을 읽지 못했다: ${run.stderr || run.stdout}`)
}
// 설정이 잘못되어 아무 파일도 보지 않았으면 통과로 치지 않는다.
if (!report.number_of_files) throw new Error('oxlint가 검사한 파일이 없다')

const found = report.diagnostics.map((d) => {
  const file = d.filename.replaceAll('\\', '/')
  if (d.code === 'eslint(max-lines)') return { key: `${file} max-lines`, message: d.message }
  const name = /^(.*) has a complexity of \d+/.exec(d.message)?.[1]
  if (d.code !== 'eslint(complexity)' || !name) throw new Error(`모르는 oxlint 결과: ${d.code} ${d.message}`)
  return { key: `${file} complexity ${name}`, message: `${d.labels[0]?.span.line}번째 줄: ${d.message}` }
})

// 이름 없는 함수는 한 파일에서 같은 열쇠가 여러 번 나올 수 있어 개수까지 맞춘다.
const left = [...known]
const added = found.filter(({ key }) => {
  const i = left.indexOf(key)
  if (i < 0) return true
  left.splice(i, 1)
  return false
})

if (added.length) {
  console.error('상한을 새로 넘었다. 파일이나 함수를 나눈다.')
  for (const a of added) console.error(`  ${JSON.stringify(a.key)}\n    ${a.message}`)
  console.error('파일이나 함수의 이름만 바꾼 것이면 scripts/lint-limits.json의 해당 줄을 고친다.')
}
if (left.length && process.argv.includes('--prune')) {
  for (const key of left) known.splice(known.indexOf(key), 1)
  writeFileSync(knownPath, `${JSON.stringify(known, null, 2)}\n`)
  console.log(`예외 ${left.length}개를 지웠다.`)
} else if (left.length) {
  console.error('더는 넘지 않는 예외가 남아 있다. node scripts/lint-limits.mjs --prune으로 지운다.')
  for (const key of left) console.error(`  ${key}`)
}
if (added.length || (left.length && !process.argv.includes('--prune'))) process.exit(1)
