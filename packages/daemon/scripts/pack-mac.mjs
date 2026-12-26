// Makes the Mac install bundle (out/krill-mac.zip). Run on macOS (arm64).
//   node scripts/pack-mac.mjs
// Install from the unpacked folder with `./runtime/node daemon.mjs install`.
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
  if (hash('sha256', archive) !== NODE_SHA256) throw new Error('The Node.js hash does not match')
  const temp = mkdtempSync(join(tmpdir(), 'krill-pack-'))
  writeFileSync(join(temp, 'node.tgz'), archive)
  execFileSync('tar', ['-xzf', join(temp, 'node.tgz'), '-C', temp, `${name}/bin/node`, `${name}/LICENSE`])
  copyFileSync(join(temp, name, 'bin/node'), join(runtime, 'node'))
  copyFileSync(join(temp, name, 'LICENSE'), join(runtime, 'NODE-LICENSE.txt'))
  await rm(temp, { recursive: true })
}

function screenApp() {
  const source = resolve(root, '../screen-mac')
  // Debug records contain the build folder. Strip them so the same source gives the same file and permissions carry over.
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
