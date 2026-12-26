// Builds the orca terminal host from the pinned commit. The clone is only read, and outputs go in out/.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PINNED = '2bff2a6317e7cfbd7edc011fe96d4649975b696e'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()

// Worktrees have no clone, so use the clone of the main checkout.
const mainRoot = dirname(git('rev-parse', '--path-format=absolute', '--git-common-dir'))
const clone = process.env.KRILL_ORCA_CLONE ?? join(mainRoot, 'docs/references/orca')
const head = git('-C', clone, 'rev-parse', 'HEAD')
if (head !== PINNED) throw new Error(`the orca clone is not at the pinned commit: ${head}`)
const dirty = git('-C', clone, 'status', '--porcelain', '--', 'native/orca-terminal-host')
if (dirty) throw new Error(`the host sources in the orca clone have been changed:\n${dirty}`)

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
