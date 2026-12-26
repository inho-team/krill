// Makes the bundle to run on the Windows host (out/krill-d0-win.zip). Code in downloaded files is not run here.
//   node scripts/pack-windows.mjs [orca-terminal-host.exe]
// On PCs with Smart App Control on, a host built by ourselves is blocked. Pass the path of the signed build from orca's official release.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundle } from './bundle.mjs'

const NODE = 'v24.11.0'
const NODE_PTY = '1.2.0-beta.19'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pack = join(root, 'out/win')
const zip = join(root, 'out/krill-d0-win.zip')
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
  const expected = sums.toString().split('\n').find((l) => l.endsWith(`  ${name}.zip`))?.split(' ')[0]
  if (!expected || hash('sha256', archive) !== expected) throw new Error('the Node.js hash differs')
  writeFileSync(join(dir, 'node.zip'), archive)
  execFileSync('unzip', ['-q', 'node.zip', `${name}/node.exe`, `${name}/LICENSE`], { cwd: dir })
  copyFileSync(join(dir, name, 'node.exe'), join(pack, 'node.exe'))
  copyFileSync(join(dir, name, 'LICENSE'), join(pack, 'NODE-LICENSE.txt'))
}

async function conpty(dir) {
  const { dist } = JSON.parse((await download(`https://registry.npmjs.org/node-pty/${NODE_PTY}`)).toString())
  const archive = await download(dist.tarball)
  if (`sha512-${hash('sha512', archive, 'base64')}` !== dist.integrity) throw new Error('the node-pty hash differs')
  writeFileSync(join(dir, 'pty.tgz'), archive)
  execFileSync('tar', ['-xzf', 'pty.tgz'], { cwd: dir })
  const base = join(dir, 'package/third_party/conpty')
  const versions = readdirSync(base).filter((n) => statSync(join(base, n)).isDirectory())
  if (versions.length !== 1) throw new Error(`there is not exactly one ConPTY version: ${versions}`)
  mkdirSync(join(pack, 'bin/conpty'), { recursive: true })
  for (const f of ['conpty.dll', 'OpenConsole.exe'])
    copyFileSync(join(base, versions[0], 'win10-x64', f), join(pack, 'bin/conpty', f))
  return versions[0]
}

rmSync(pack, { recursive: true, force: true })
rmSync(zip, { force: true })
mkdirSync(join(pack, 'bin'), { recursive: true })
const temps = [1, 2].map(() => mkdtempSync(join(tmpdir(), 'krill-d0-pack-')))
const [, conptyVersion] = await Promise.all([node(temps[0]), conpty(temps[1]), bundle(pack)])
for (const t of temps) rmSync(t, { recursive: true })
copyFileSync(process.argv[2] ?? join(root, 'out/host/win32/orca-terminal-host.exe'), join(pack, 'bin/orca-terminal-host.exe'))
copyFileSync(join(root, 'NOTICE.md'), join(pack, 'NOTICE.md'))

const names = readdirSync(pack, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => relative(pack, join(e.parentPath, e.name)))
  .sort()
const sha256 = Object.fromEntries(names.map((n) => [n, hash('sha256', readFileSync(join(pack, n)))]))
writeFileSync(join(pack, 'manifest.json'), JSON.stringify({ node: NODE, conpty: conptyVersion, sha256 }, null, 2))
execFileSync('zip', ['-qr', zip, '.'], { cwd: pack })
console.log(JSON.stringify({ conpty: conptyVersion, zipMb: Math.round(statSync(zip).size / 1048576), sha256: hash('sha256', readFileSync(zip)) }))
