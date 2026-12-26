// main(ESM)과 preload(CJS, sandbox 요구)를 esbuild로 묶는다. 서버·orca 연결기까지 한 파일에 넣는다.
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
  // ssh2가 있으면 쓰는 네이티브 모듈이다. 없어도 붙는다.
  external: ['electron', 'cpu-features', '*.node'],
  logLevel: 'warning',
}
// 묶은 CJS 의존성(ws 등)이 require를 쓰므로 ESM 안에 require를 만들어 둔다.
const banner = {
  js: "import { createRequire as __pitterDesktopRequire } from 'node:module'; const require = __pitterDesktopRequire(import.meta.url);",
}
await build({ ...common, entryPoints: ['src/entry.ts'], outfile: 'out/main.mjs', format: 'esm', banner })
await build({ ...common, entryPoints: ['src/preload.ts'], outfile: 'out/preload.cjs', format: 'cjs' })
await build({ ...common, entryPoints: ['src/browser-preload.ts'], outfile: 'out/browser-preload.cjs', format: 'cjs' })
await build({ ...common, entryPoints: ['src/passkey-preload.ts'], outfile: 'out/passkey-preload.cjs', format: 'cjs' })
// 크롬 확장 프로그램(orca 원본). 확장을 켠 때만 읽는다.
await bundleExtensions(resolve('out'))

// pitter 명령(설계: krill-cli-tickets). 실행 스크립트·스킬 본문·설치용 안내문을 한 폴더에 모은다.
const cli = '../../packages/cli'
// 이름이 바뀌거나 지운 스킬이 이전 빌드에서 남지 않게 비운다.
rmSync('out/cli', { recursive: true, force: true })
await build({ ...common, entryPoints: [`${cli}/src/main.ts`], outfile: 'out/cli/pitter.mjs', format: 'esm' })
// 옛 이름의 링크(~/.local/bin/krill)도 계속 동작하게 두 이름으로 놓는다.
for (const name of ['pitter', 'krill']) {
  cpSync('cli/pitter', `out/cli/${name}`)
  chmodSync(`out/cli/${name}`, 0o755)
}
cpSync(`${cli}/src/skills`, 'out/cli/skills', { recursive: true })
cpSync(`${cli}/stubs`, 'out/cli/stubs', { recursive: true })
// 다른 기기에서 받아 실행하는 설치 스크립트. 서버가 주소를 채운다.
for (const f of ['install.sh', 'install.ps1']) cpSync(`${cli}/install/${f}`, `out/cli/${f}`)

// 트랙패드 쓸어넘기기(macOS). Node-API만 쓰므로 Electron 판이 바뀌어도 다시 만들지 않는다.
if (process.platform === 'darwin') {
  mkdirSync('out/native', { recursive: true })
  const flags = '-bundle -undefined dynamic_lookup -fobjc-arc -Os -mmacosx-version-min=11.0 -framework AppKit'
  const defines = '-DNAPI_VERSION=8 -DNODE_GYP_MODULE_NAME=pitter_trackpad'
  const files = ['-I', headers.include_dir, 'native/trackpad.m', '-o', 'out/native/trackpad.node']
  execFileSync('clang', [...`${flags} ${defines}`.split(' '), ...files], { stdio: 'inherit' })
}

// 연결한 기기의 Pitter 데몬을 업데이트할 때 보낼 파일.
await bundleApp(resolve('out/daemon'))

// 지식. 자료 읽기는 모르는 PDF와 HTML을 여는 자식 프로세스이고 색인은 작업 스레드라 앱 본체와 따로 묶는다.
// 읽기 파일 안에 PDFium이 들어간다.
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
// 3D 장면 키트와 내장 장소.
await buildKit(resolve('out/scene'))
