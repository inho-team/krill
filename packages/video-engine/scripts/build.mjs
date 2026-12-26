// Builds the video engine (vengine). The output goes in out/.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') throw new Error('The video engine builds only on macOS for now')
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
try {
  execFileSync('cargo', ['--version'], { stdio: 'ignore' })
} catch {
  throw new Error('Cannot build the video engine without cargo. Install Rust from https://rustup.rs')
}
const target = join(root, 'out/target')
execFileSync('cargo', ['build', '--release', '--locked', '--target-dir', target, ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
})
const built = join(target, 'release/vengine')
const out = join(root, 'out/bin/vengine')
mkdirSync(dirname(out), { recursive: true })
copyFileSync(built, out)
console.log(`vengine sha256 ${createHash('sha256').update(readFileSync(out)).digest('hex')}`)
