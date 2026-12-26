// Builds the orca terminal host from the pinned commit. The clone is only read, and the output goes in out/.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PINNED = '2bff2a6317e7cfbd7edc011fe96d4649975b696e'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()

// If the worktree has no clone, use the one in the main checkout.
const mainRoot = dirname(git('rev-parse', '--path-format=absolute', '--git-common-dir'))
const clone =
  process.env.KRILL_ORCA_CLONE ??
  [resolve(root, '../..'), mainRoot].map((r) => join(r, 'docs/references/orca')).find((c) => existsSync(c))
if (!clone)
  throw new Error('No orca clone: docs/references/orca (follow the clone setup in packages/orca-client/NOTICE.md)')
const head = git('-C', clone, 'rev-parse', 'HEAD')
if (head !== PINNED) throw new Error(`The orca clone is not at the pinned commit: ${head}`)
const dirty = git('-C', clone, 'status', '--porcelain', '--', 'native/orca-terminal-host')
if (dirty) throw new Error(`The host sources in the orca clone have been modified:\n${dirty}`)

try {
  execFileSync('cargo', ['--version'], { stdio: 'ignore' })
} catch {
  throw new Error('Cannot build the terminal host without cargo. Install Rust from https://rustup.rs')
}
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
  ],
  { cwd: root, stdio: 'inherit' },
)
const name = process.platform === 'win32' ? 'orca-terminal-host.exe' : 'orca-terminal-host'
const built = join(target, 'release', name)
const out = join(root, 'out/host', process.platform, name)
mkdirSync(dirname(out), { recursive: true })
copyFileSync(built, out)
console.log(`${name} sha256 ${createHash('sha256').update(readFileSync(out)).digest('hex')}`)
