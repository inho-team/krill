// vitest를 돌릴 수 없는 Windows PC에서 쓸 확인 묶음(out/krill-d1-win.zip)을 만든다. 받은 파일의 코드는 여기서 실행하지 않는다.
//   node scripts/pack-check.mjs <orca 1.4.314에서 꺼낸 orca-terminal-host.exe>
//   node scripts/pack-check.mjs --local   이 기기에서 바로 돌릴 폴더(out/check)만 만든다
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

/** 확인한 호스트. packages/daemon/NOTICE.md */
const HOST_SHA256 = '7d09889dfd6c7591670164f37d14d2f675e4d6ba0c8190e122da3e66a9f61eb3'
const NODE = 'v24.24.0'
const NODE_PTY = '1.2.0-beta.19'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const local = process.argv[2] === '--local'
const pack = join(root, local ? 'out/check' : 'out/win')
const zip = join(root, 'out/krill-d1-win.zip')
const hash = (algorithm, data, encoding = 'hex') => createHash(algorithm).update(data).digest(encoding)

async function download(url) {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

async function node(dir) {
  const name = `node-${NODE}-win-x64`
  const [archive, sums] = await Promise.all(
    [`${name}.zip`, 'SHASUMS256.txt'].map((f) => download(`https://nodejs.org/dist/${NODE}/${f}`)),
  )
  const expected = sums
    .toString()
    .split('\n')
    .find((l) => l.endsWith(`  ${name}.zip`))
    ?.split(' ')[0]
  if (!expected || hash('sha256', archive) !== expected) throw new Error('Node.js 해시가 다르다')
  writeFileSync(join(dir, 'node.zip'), archive)
  execFileSync('unzip', ['-q', 'node.zip', `${name}/node.exe`, `${name}/LICENSE`], { cwd: dir })
  copyFileSync(join(dir, name, 'node.exe'), join(pack, 'node.exe'))
  copyFileSync(join(dir, name, 'LICENSE'), join(pack, 'NODE-LICENSE.txt'))
}

async function conpty(dir) {
  const { dist } = JSON.parse((await download(`https://registry.npmjs.org/node-pty/${NODE_PTY}`)).toString())
  const archive = await download(dist.tarball)
  if (`sha512-${hash('sha512', archive, 'base64')}` !== dist.integrity) throw new Error('node-pty 해시가 다르다')
  writeFileSync(join(dir, 'pty.tgz'), archive)
  execFileSync('tar', ['-xzf', 'pty.tgz'], { cwd: dir })
  const base = join(dir, 'package/third_party/conpty')
  const versions = readdirSync(base).filter((n) => statSync(join(base, n)).isDirectory())
  if (versions.length !== 1) throw new Error(`ConPTY 버전이 하나가 아니다: ${versions}`)
  mkdirSync(join(pack, 'bin/conpty'), { recursive: true })
  for (const f of ['conpty.dll', 'OpenConsole.exe'])
    copyFileSync(join(base, versions[0], 'win10-x64', f), join(pack, 'bin/conpty', f))
  return versions[0]
}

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
  process.exit(0)
}

const host = process.argv[2]
if (!host || hash('sha256', readFileSync(host)) !== HOST_SHA256) throw new Error('확인한 호스트가 아니다')
await rm(zip, { force: true })
const temps = [1, 2].map(() => mkdtempSync(join(tmpdir(), 'krill-d1-pack-')))
const [, conptyVersion] = await Promise.all([node(temps[0]), conpty(temps[1]), bundle()])
for (const t of temps) await rm(t, { recursive: true })
copyFileSync(host, join(pack, 'bin/orca-terminal-host.exe'))
copyFileSync(join(root, 'NOTICE.md'), join(pack, 'NOTICE.md'))

const names = readdirSync(pack, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => relative(pack, join(e.parentPath, e.name)))
  .sort()
const sha256 = Object.fromEntries(names.map((n) => [n, hash('sha256', readFileSync(join(pack, n)))]))
writeFileSync(join(pack, 'manifest.json'), JSON.stringify({ node: NODE, conpty: conptyVersion, sha256 }, null, 2))
execFileSync('zip', ['-qr', zip, '.'], { cwd: pack })
console.log(
  JSON.stringify({
    conpty: conptyVersion,
    zipMb: Math.round(statSync(zip).size / 1048576),
    sha256: hash('sha256', readFileSync(zip)),
  }),
)
