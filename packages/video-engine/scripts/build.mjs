// 영상 엔진(vengine)을 빌드한다. 산출물은 out/에 둔다.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') throw new Error('영상 엔진은 지금 macOS에서만 빌드한다')
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
try {
  execFileSync('cargo', ['--version'], { stdio: 'ignore' })
} catch {
  throw new Error('cargo가 없어 영상 엔진을 빌드할 수 없다. https://rustup.rs 로 Rust를 설치한다')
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
