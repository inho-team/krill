// Downloads the Node that runs the pitter command into out/node. The official build is used as is, signature included.
// It is not re-signed as Pitter, so code run with this file does not look like Pitter.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// When upgrading, change both the value in https://nodejs.org/dist/<version>/SHASUMS256.txt and the value of the extracted bin/node.
const VERSION = 'v24.24.0'
const ARCHIVE = 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14'
const BINARY = '83f766c7d54f39f0f8f99bf6ae4364c1db505399c2fb270155d3d975d2789c37'
/** Apple team of the Node.js Foundation. */
const TEAM = 'HX7739G8FX'

if (process.platform !== 'darwin' || process.arch !== 'arm64')
  throw new Error('This can only be built on an Apple Silicon Mac.')
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const out = fileURLToPath(new URL('../out/node', import.meta.url))
const node = join(out, 'node')
const ready = () => existsSync(join(out, 'LICENSE')) && existsSync(node) && sha256(readFileSync(node)) === BINARY

if (!ready()) {
  const name = `node-${VERSION}-darwin-arm64`
  const url = `https://nodejs.org/dist/${VERSION}/${name}.tar.gz`
  const res = await fetch(url, { signal: AbortSignal.timeout(300_000) })
  if (!res.ok) throw new Error(`Could not download Node (${res.status}): ${url}`)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (sha256(bytes) !== ARCHIVE) throw new Error('The hash of the downloaded Node does not match.')
  const tmp = mkdtempSync(join(tmpdir(), 'pitter-node-'))
  try {
    const archive = join(tmp, 'node.tar.gz')
    writeFileSync(archive, bytes)
    rmSync(out, { recursive: true, force: true })
    mkdirSync(out, { recursive: true })
    for (const [strip, file] of [
      ['2', 'bin/node'],
      ['1', 'LICENSE'],
    ])
      execFileSync('/usr/bin/tar', ['-xzf', archive, '-C', out, '--strip-components', strip, `${name}/${file}`])
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
  if (!ready()) throw new Error('The hash of the extracted Node does not match.')
}
execFileSync('/usr/bin/codesign', ['--verify', '--strict', `-R=certificate leaf[subject.OU] = "${TEAM}"`, node])
