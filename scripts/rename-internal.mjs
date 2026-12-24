// 코드 안에서만 쓰는 이름을 krill에서 pitter로 바꾼다. 여러 번 실행해도 결과가 같다.
// 이 변경 전에 갈라진 브랜치는 먼저 `node scripts/rename-internal.mjs`를 실행해 커밋한 뒤 main을 합친다.
// 설치본, 다른 기기, 저장된 데이터와 주고받는 이름(krill 명령, krill-* 스킬, KRILL_*, x-krill-*,
// dev.krill.*, 데이터 폴더, krill Screen)은 바꾸지 않는다.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const RULES = [
  [/@krill\//g, '@pitter/'],
  [/window\.krill\b/g, 'window.pitter'],
  // Swift 화면 모듈(KrillScreenCore)은 앱 이름과 함께 바꾼다.
  [/Krill(?!ScreenCore)(?=[A-Z][a-z])/g, 'Pitter'],
  [/(?<=[a-z])Krill\b/g, 'Pitter'],
  [/krill(?=[A-Z][a-z])/g, 'pitter'],
  [/--krill-accent/g, '--pitter-accent'],
  // 시험이 window에서 꺼내 쓰는 모양.
  [/\{ krill: \{ sessionToken/g, '{ pitter: { sessionToken'],
  [/\{ krill\?: (?=unknown|Record|\{)/g, '{ pitter?: '],
  [/(?<=[)}>])\.krill\b/g, '.pitter'],
  // 데스크톱 앱의 main과 preload 사이의 이름.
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
console.log(`${changed}개 파일을 바꿨다.`)
