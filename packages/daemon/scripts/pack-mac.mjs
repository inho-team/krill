// 맥 설치 묶음(out/krill-mac.zip)을 만든다. macOS(arm64)에서 돌린다.
//   node scripts/pack-mac.mjs
// 푼 폴더에서 `./runtime/node daemon.mjs install`로 설치한다.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundleApp } from './bundle.mjs'
import { download, hash, NODE, zipPack } from './win-files.mjs'

const NODE_SHA256 = 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const at = join(root, 'out/mac')
const pack = join(at, 'krill-mac')
const runtime = join(pack, 'runtime')

async function node() {
  const name = `node-${NODE}-darwin-arm64`
  const archive = await download(`https://nodejs.org/dist/${NODE}/${name}.tar.gz`)
  if (hash('sha256', archive) !== NODE_SHA256) throw new Error('Node.js 해시가 다르다')
  const temp = mkdtempSync(join(tmpdir(), 'krill-pack-'))
  writeFileSync(join(temp, 'node.tgz'), archive)
  execFileSync('tar', ['-xzf', join(temp, 'node.tgz'), '-C', temp, `${name}/bin/node`, `${name}/LICENSE`])
  copyFileSync(join(temp, name, 'bin/node'), join(runtime, 'node'))
  copyFileSync(join(temp, name, 'LICENSE'), join(runtime, 'NODE-LICENSE.txt'))
  await rm(temp, { recursive: true })
}

function screenApp() {
  const source = resolve(root, '../screen-mac')
  // 디버그 기록에는 빌드한 폴더가 들어 있다. 빼야 같은 소스가 같은 파일이 되어 권한이 이어진다.
  const swift = ['build', '-c', 'release', '--package-path', source, '-Xlinker', '-S']
  execFileSync('swift', swift, { stdio: 'inherit' })
  const built = execFileSync('swift', [...swift, '--show-bin-path'], { encoding: 'utf8' }).trim()
  const app = join(pack, 'krill Screen.app')
  const exe = join(app, 'Contents/MacOS/krill-screen')
  mkdirSync(dirname(exe), { recursive: true })
  copyFileSync(join(source, 'Info.plist'), join(app, 'Contents/Info.plist'))
  copyFileSync(join(built, 'krill-screen'), exe)
  execFileSync('codesign', ['--force', '--sign', '-', '--identifier', 'dev.krill.screen', app])
  execFileSync('codesign', ['--verify', '--strict', app])
}

await rm(at, { recursive: true, force: true })
mkdirSync(runtime, { recursive: true })
screenApp()
await Promise.all([node(), bundleApp()])
copyFileSync(join(root, 'out/app/daemon.mjs'), join(pack, 'daemon.mjs'))
copyFileSync(join(root, 'out/app/launcher.mjs'), join(runtime, 'launcher.mjs'))
for (const f of ['NOTICE.md', 'THIRD-PARTY.txt']) copyFileSync(join(root, f), join(runtime, f))
await zipPack(pack, { node: NODE }, join(root, 'out/krill-mac.zip'), at, 'krill-mac')
