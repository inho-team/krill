// Windows 묶음에 넣을 공식 파일을 내려받고 해시를 확인한다. 받은 파일의 코드는 실행하지 않는다.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HOST_SHA256 } from '../src/install/host-sha256.ts'

export const NODE = 'v24.24.0'
const NODE_PTY = '1.2.0-beta.19'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const hash = (algorithm, data, encoding = 'hex') => createHash(algorithm).update(data).digest(encoding)

export async function download(url) {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

async function node(dir, pack) {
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

async function conpty(dir, pack) {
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

/** pack 폴더에 node.exe, 호스트, ConPTY와 고지 파일을 둔다. */
export async function addWindowsFiles(pack, host) {
  if (!host || hash('sha256', readFileSync(host)) !== HOST_SHA256) throw new Error('확인한 호스트가 아니다')
  mkdirSync(join(pack, 'bin'), { recursive: true })
  const temps = [1, 2].map(() => mkdtempSync(join(tmpdir(), 'krill-pack-')))
  const [, conptyVersion] = await Promise.all([node(temps[0], pack), conpty(temps[1], pack)])
  for (const t of temps) await rm(t, { recursive: true })
  copyFileSync(host, join(pack, 'bin/orca-terminal-host.exe'))
  for (const f of ['NOTICE.md', 'THIRD-PARTY.txt']) copyFileSync(join(root, f), join(pack, f))
  return { node: NODE, conpty: conptyVersion }
}

/** 파일마다 해시를 적은 manifest.json을 두고, at 폴더 안의 name을 압축한다. */
export async function zipPack(pack, versions, zip, at = pack, name = '.') {
  const names = readdirSync(pack, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(pack, join(e.parentPath, e.name)))
    .sort()
  const sha256 = Object.fromEntries(names.map((n) => [n, hash('sha256', readFileSync(join(pack, n)))]))
  writeFileSync(join(pack, 'manifest.json'), JSON.stringify({ ...versions, sha256 }, null, 2))
  await rm(zip, { force: true })
  execFileSync('zip', ['-qr', zip, name], { cwd: at })
  const zipMb = Math.round(statSync(zip).size / 1048576)
  console.log(JSON.stringify({ ...versions, zipMb, sha256: hash('sha256', readFileSync(zip)) }))
}
