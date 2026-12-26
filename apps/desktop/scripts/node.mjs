// pitter 명령을 돌릴 Node를 받아 out/node에 둔다. 공식 배포본을 서명까지 그대로 쓴다.
// Pitter의 서명으로 바꾸지 않는다. 그래야 이 파일로 돌린 코드가 Pitter로 보이지 않는다.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// 올릴 때는 https://nodejs.org/dist/<버전>/SHASUMS256.txt의 값과, 압축을 푼 bin/node의 값을 함께 바꾼다.
const VERSION = 'v24.24.0'
const ARCHIVE = 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14'
const BINARY = '83f766c7d54f39f0f8f99bf6ae4364c1db505399c2fb270155d3d975d2789c37'
/** Node.js Foundation의 Apple 팀. */
const TEAM = 'HX7739G8FX'

if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Apple Silicon 맥에서만 만든다.')
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const out = fileURLToPath(new URL('../out/node', import.meta.url))
const node = join(out, 'node')
const ready = () => existsSync(join(out, 'LICENSE')) && existsSync(node) && sha256(readFileSync(node)) === BINARY

if (!ready()) {
  const name = `node-${VERSION}-darwin-arm64`
  const url = `https://nodejs.org/dist/${VERSION}/${name}.tar.gz`
  const res = await fetch(url, { signal: AbortSignal.timeout(300_000) })
  if (!res.ok) throw new Error(`Node를 받지 못했다(${res.status}): ${url}`)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (sha256(bytes) !== ARCHIVE) throw new Error('받은 Node의 해시가 다르다.')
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
  if (!ready()) throw new Error('압축을 푼 Node의 해시가 다르다.')
}
execFileSync('/usr/bin/codesign', ['--verify', '--strict', `-R=certificate leaf[subject.OU] = "${TEAM}"`, node])
