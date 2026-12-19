// Windows 설치 묶음(out/krill-daemon-win-x64.zip)을 만든다.
//   node scripts/pack-install.mjs <orca 1.4.314에서 꺼낸 orca-terminal-host.exe>
// 푼 폴더에서 `.\\node.exe daemon.mjs install`로 설치한다.
import { copyFileSync, mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundleApp } from './bundle.mjs'
import { addWindowsFiles, zipPack } from './win-files.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const at = join(root, 'out/install')
const pack = join(at, 'krill-daemon')

await rm(at, { recursive: true, force: true })
mkdirSync(pack, { recursive: true })
const [versions] = await Promise.all([addWindowsFiles(pack, process.argv[2]), bundleApp()])
for (const f of ['daemon.mjs', 'launcher.mjs']) copyFileSync(join(root, 'out/app', f), join(pack, f))
await zipPack(pack, versions, join(root, 'out/krill-daemon-win-x64.zip'), at, 'krill-daemon')
