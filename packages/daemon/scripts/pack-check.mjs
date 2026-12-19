// vitest를 돌릴 수 없는 Windows PC에서 쓸 확인 묶음(out/krill-d1-win.zip)을 만든다.
//   node scripts/pack-check.mjs <orca 1.4.314에서 꺼낸 orca-terminal-host.exe>
//   node scripts/pack-check.mjs --local   이 기기에서 바로 돌릴 폴더(out/check)만 만든다
import { copyFileSync, mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { addWindowsFiles, zipPack } from './win-files.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const local = process.argv[2] === '--local'
const pack = join(root, local ? 'out/check' : 'out/win')

const bundle = () =>
  build({
    entryPoints: [join(root, 'test/windows-check.ts'), join(root, 'test/driver.ts')],
    outdir: pack,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'error',
  })

await rm(pack, { recursive: true, force: true })
mkdirSync(join(pack, 'bin'), { recursive: true })
if (local) {
  await bundle()
  const name = process.platform === 'win32' ? 'orca-terminal-host.exe' : 'orca-terminal-host'
  copyFileSync(join(root, 'out/host', process.platform, name), join(pack, 'bin', name))
} else {
  const [versions] = await Promise.all([addWindowsFiles(pack, process.argv[2]), bundle()])
  await zipPack(pack, versions, join(root, 'out/krill-d1-win.zip'))
}
