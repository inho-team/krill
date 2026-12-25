// packages/server/src의 파일을 기능별 폴더로 옮기고 import 경로를 고친다. 다시 실행해도 된다.
// 이 이동 전에 갈라진 브랜치는 먼저 main을 합쳐 충돌을 풀고, 그다음 실행해 새 파일에 남은 옛 경로를 고친다.
// 합치기 전에 실행하면 충돌이 크게 늘어난다(Git은 옮긴 파일의 수정을 스스로 따라간다).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

const FOLDERS = {
  shared: 'access-jwt one-time-codes',
  storage: 'store',
  orca: 'local-pairing orca-deps',
  hosts: 'daemon-connection daemon-links daemon-routes hosts-service machine-routes settings-routes',
  terminals:
    'input-queue phone-fit terminal-agents terminal-chat terminal-files terminal-images terminal-live terminal-relay terminals',
  callers: 'cli-caller cli-lookup cli-messages cli-paths',
  agents: 'agent-files agent-relay agent-status asks awake-routes speech-routes visual-routes',
  git: 'discard file-routes git-contents git-routes notes removed-branches review-routes reviews worktree-routes worktree-service',
  browser:
    'browser browser-agent browser-cli-routes browser-pick browser-routes browser-screen browser-sessions browser-site browser-url browser-ws',
  computer: 'computer-apps computer-control computer-links computer-routes screen-ws',
  devices: 'device-routes device-ws devices log-routes logs',
  connections: 'connections-store',
  video: 'sculta video video-routes',
  teams: 'assistant teams teams-routes tickets',
  workflows: 'usage-gate workflow-engine workflow-followups workflow-routes workflows',
  tasks: 'cli-tasks task-store task-text task-watch',
  channels: 'bot-skills bot-tools channel-chat channels chat-routing',
  schedule: 'calendar google-calendar schedule',
  remote:
    'admin-lock admin-lock-routes alerts cloudflare cloudflared native-push passkey push remote tailscale web-push',
  cli: 'cli-access cli-bundle cli-devices cli-remote cli-terminals',
  app: 'agent-ws calls external http ws',
}
const SRC = 'packages/server/src'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(root)
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const list = (...paths) =>
  git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...paths)
    .split('\0')
    .filter((f) => f && existsSync(f))

const moves = new Map()
for (const [folder, names] of Object.entries(FOLDERS))
  for (const name of names.split(' ')) moves.set(`${SRC}/${name}.ts`, `${SRC}/${folder}/${name}.ts`)

const CODE = /\.(ts|tsx|mts|mjs)$/
// 옮기기 전 위치를 기준으로 import를 풀어 새 위치에 맞게 다시 쓴다.
const rewrite = (file, text) => {
  const home = moves.get(file) ?? file
  return text.replace(/(\b(?:from|import|mock)\s*\(?\s*)(['"])(\.\.?\/[^'"\n]+)\2/g, (all, head, quote, spec) => {
    const target = posix.join(posix.dirname(file), spec).replace(/\.js$/, '.ts')
    const moved = moves.get(target) ?? target
    if (home === file && moved === target) return all
    const path = posix.relative(posix.dirname(home), moved)
    const next = (path.startsWith('.') ? path : `./${path}`).replace(/\.ts$/, spec.endsWith('.js') ? '.js' : '.ts')
    return `${head}${quote}${next}${quote}`
  })
}

const changed = []
for (const file of list('packages', 'apps').filter((f) => CODE.test(f))) {
  const text = readFileSync(file, 'utf8')
  // 주석이 가리키는 경로도 함께 고친다.
  const next = rewrite(file, text).replace(/packages\/server\/src\/[\w-]+\.ts/g, (path) => moves.get(path) ?? path)
  if (next !== text) {
    writeFileSync(file, next)
    changed.push(moves.get(file) ?? file)
  }
}
let count = 0
for (const [from, to] of moves) {
  if (!existsSync(from)) continue
  if (existsSync(to)) throw new Error(`옮길 자리에 이미 파일이 있다: ${to}`)
  mkdirSync(dirname(to), { recursive: true })
  // 아직 더하지 않은 파일은 git mv가 받지 않는다.
  git('add', '--', from)
  git('mv', from, to)
  count++
}
const limits = 'scripts/lint-limits.json'
if (existsSync(limits)) {
  const known = JSON.parse(readFileSync(limits, 'utf8'))
  const next = known.map((key) => key.replace(/^\S+/, (path) => moves.get(path) ?? path)).sort()
  writeFileSync(limits, `${JSON.stringify(next, null, 2)}\n`)
}
if (changed.length)
  execFileSync('npx', ['prettier', '--write', '--log-level', 'warn', ...changed], { stdio: 'inherit' })

console.log(`파일 ${count}개를 옮기고 ${changed.length}개의 경로를 고쳤다.`)
const loose = list(SRC).filter((f) => posix.dirname(f) === SRC && f.endsWith('.ts') && f !== `${SRC}/index.ts`)
if (loose.length) console.log(`폴더를 정하지 않은 파일이다. 직접 옮긴다:\n  ${loose.join('\n  ')}`)
