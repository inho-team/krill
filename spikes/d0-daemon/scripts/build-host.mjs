// orca 터미널 호스트를 고정 커밋에서 빌드한다. 클론은 읽기만 하고 산출물은 out/에 둔다.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PINNED = '2bff2a6317e7cfbd7edc011fe96d4649975b696e'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()

// 워크트리에는 클론이 없으므로 본 체크아웃의 클론을 쓴다.
const mainRoot = dirname(git('rev-parse', '--path-format=absolute', '--git-common-dir'))
const clone = process.env.KRILL_ORCA_CLONE ?? join(mainRoot, 'docs/references/orca')
const head = git('-C', clone, 'rev-parse', 'HEAD')
if (head !== PINNED) throw new Error(`orca 클론이 고정 커밋이 아니다: ${head}`)
const dirty = git('-C', clone, 'status', '--porcelain', '--', 'native/orca-terminal-host')
if (dirty) throw new Error(`orca 클론의 호스트 소스가 바뀌어 있다:\n${dirty}`)

const windows = process.argv.includes('--windows')
const triple = 'x86_64-pc-windows-gnu'
const target = join(root, 'out/target')
execFileSync(
  'cargo',
  [
    'build',
    '--release',
    '--locked',
    '--manifest-path',
    join(clone, 'native/orca-terminal-host/Cargo.toml'),
    '--target-dir',
    target,
    ...(windows ? ['--target', triple] : []),
  ],
  { cwd: root, stdio: 'inherit' },
)
const name = windows ? 'orca-terminal-host.exe' : 'orca-terminal-host'
const built = join(target, windows ? triple : '', 'release', name)
const out = join(root, 'out/host', windows ? 'win32' : process.platform, name)
mkdirSync(dirname(out), { recursive: true })
copyFileSync(built, out)
console.log(`${name} sha256 ${createHash('sha256').update(readFileSync(out)).digest('hex')}`)
