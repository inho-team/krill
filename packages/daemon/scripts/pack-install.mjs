// Makes the Windows install bundle (out/krill-daemon-win-x64.zip).
//   node scripts/pack-install.mjs <orca-terminal-host.exe taken from orca 1.4.314>
// Install from the unpacked folder with `.\\node.exe daemon.mjs install`.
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
