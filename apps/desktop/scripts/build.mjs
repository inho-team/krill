// Bundles main (ESM) and preload (CJS, required by the sandbox) with esbuild. The server and the orca connector go into the same file.
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import headers from 'node-api-headers'
import { bundleApp } from '../../../packages/daemon/scripts/bundle.mjs'
import { bundleExtensions } from './extensions.mjs'
import { notices } from './notices.mjs'
import { buildKit } from '../../../packages/scene/scripts/build.mjs'

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  // A native module ssh2 uses when present. It connects without it too.
  external: ['electron', 'cpu-features', '*.node'],
  logLevel: 'warning',
}
// Bundled CJS dependencies (ws and others) use require, so create a require inside the ESM.
const banner = {
  js: "import { createRequire as __pitterDesktopRequire } from 'node:module'; const require = __pitterDesktopRequire(import.meta.url);",
}
await build({ ...common, entryPoints: ['src/entry.ts'], outfile: 'out/main.mjs', format: 'esm', banner })
await build({ ...common, entryPoints: ['src/preload.ts'], outfile: 'out/preload.cjs', format: 'cjs' })
await build({ ...common, entryPoints: ['src/browser-preload.ts'], outfile: 'out/browser-preload.cjs', format: 'cjs' })
await build({ ...common, entryPoints: ['src/passkey-preload.ts'], outfile: 'out/passkey-preload.cjs', format: 'cjs' })
// Chrome extensions (original orca code). Read only when extensions are on.
await bundleExtensions(resolve('out'))

// The pitter command (design: krill-cli-tickets). Collects the run script, skill bodies, and install guides in one folder.
const cli = '../../packages/cli'
// Empty it so renamed or removed skills do not remain from an earlier build.
rmSync('out/cli', { recursive: true, force: true })
await build({ ...common, entryPoints: [`${cli}/src/main.ts`], outfile: 'out/cli/pitter.mjs', format: 'esm' })
// Installed under both names so links to the old name (~/.local/bin/krill) keep working.
for (const name of ['pitter', 'krill']) {
  cpSync('cli/pitter', `out/cli/${name}`)
  chmodSync(`out/cli/${name}`, 0o755)
}
cpSync(`${cli}/src/skills`, 'out/cli/skills', { recursive: true })
cpSync(`${cli}/stubs`, 'out/cli/stubs', { recursive: true })
// Install script that other devices download and run. The server fills in the address.
for (const f of ['install.sh', 'install.ps1']) cpSync(`${cli}/install/${f}`, `out/cli/${f}`)

// Trackpad swipe (macOS). Uses only Node-API, so it is not rebuilt when the Electron version changes.
if (process.platform === 'darwin') {
  mkdirSync('out/native', { recursive: true })
  const flags = '-bundle -undefined dynamic_lookup -fobjc-arc -Os -mmacosx-version-min=11.0 -framework AppKit'
  const defines = '-DNAPI_VERSION=8 -DNODE_GYP_MODULE_NAME=pitter_trackpad'
  const files = ['-I', headers.include_dir, 'native/trackpad.m', '-o', 'out/native/trackpad.node']
  execFileSync('clang', [...`${flags} ${defines}`.split(' '), ...files], { stdio: 'inherit' })
}

// Files to send when updating the Pitter daemon on a connected device.
await bundleApp(resolve('out/daemon'))

// Knowledge. Reading sources is a child process that opens unknown PDFs and HTML, and the index is a worker thread, so both are bundled apart from the app.
// PDFium is inside the reader file.
rmSync('out/knowledge', { recursive: true, force: true })
const knowledge = await build({
  ...common,
  sourcemap: false,
  metafile: true,
  entryPoints: {
    reader: '../../packages/server/src/knowledge/reader/main.ts',
    'index-worker': '../../packages/server/src/knowledge/index-worker.ts',
  },
  outdir: 'out/knowledge',
  outExtension: { '.js': '.mjs' },
  format: 'esm',
  banner,
})
writeFileSync('out/knowledge/NOTICE.md', notices(knowledge.metafile))
// Mail. Each untrusted message is cleaned in a thread of its own, so that part is a separate file.
rmSync('out/mail', { recursive: true, force: true })
const mail = (entry, more) =>
  build({ ...common, sourcemap: false, metafile: true, entryPoints: [`../../packages/mail/src/${entry}.ts`], ...more })
const cleaning = await mail('clean-worker', { outfile: 'out/mail/clean-worker.mjs', format: 'esm', banner })
// The reading part goes into main.mjs. It is resolved here only to collect the licenses of both parts.
const reading = await mail('index', { outdir: 'out/mail', write: false, format: 'esm' })
writeFileSync('out/mail/NOTICE.md', notices({ inputs: { ...cleaning.metafile.inputs, ...reading.metafile.inputs } }))
// 3D scene kit and built-in places.
await buildKit(resolve('out/scene'))
