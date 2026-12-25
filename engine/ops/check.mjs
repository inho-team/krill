// 엔진 검사: 형식, lint, 시험, 층 규칙. `pnpm check:engine`이 부른다(맥북과 CI의 macOS·Windows).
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

// 층 규칙(ARCHITECTURE.md). 어기면 어느 crate가 무엇을 썼는지 보이고 멈춘다.
const PREFIX = 'pitter-trade-'
/** crate가 쓸 수 있는 워크스페이스 crate. '*'는 제한 없음, 함수는 이름으로 판단한다. */
const ALLOWED = {
  error: [],
  core: ['error'],
  cli: '*',
}
/** 표에 없는 crate에 적용한다. venue-*끼리는 서로 쓰지 않고, script와 backtest는 venue-*를 쓰지 않는다. */
function allowedByPattern(name, dep) {
  if (name.startsWith('venue-') && dep.startsWith('venue-') && dep !== 'venue') return false
  if ((name === 'script' || name === 'backtest') && dep.startsWith('venue')) return false
  return true
}

const meta = JSON.parse(cargo(['metadata', '--format-version', '1', '--no-deps', '--locked'], true))
const members = new Set(meta.packages.map((p) => p.name))
const broken = []
for (const p of meta.packages) {
  if (!p.name.startsWith(PREFIX)) broken.push(`${p.name}: crate 이름은 ${PREFIX}로 시작한다`)
  const name = p.name.slice(PREFIX.length)
  const rule = ALLOWED[name]
  for (const d of p.dependencies) {
    if (!members.has(d.name)) continue
    const dep = d.name.slice(PREFIX.length)
    const ok = rule === '*' ? true : rule ? rule.includes(dep) : allowedByPattern(name, dep)
    if (!ok) broken.push(`${p.name} → ${d.name}: 층 규칙에 어긋난다`)
  }
}
if (broken.length) {
  console.error(`층 규칙 위반\n  ${broken.join('\n  ')}`)
  process.exit(1)
}
console.log(`층 규칙 통과(crate ${meta.packages.length}개)`)
