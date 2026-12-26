import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CliBundle } from '@pitter/protocol'

export type InstallFiles = {
  bundle: CliBundle
  /** 주소를 채우기 전의 설치 스크립트. */
  sh: string
  ps1: string
}

/** 앱이 있는 컴퓨터에서만 되는 명령의 스킬. 다른 기기에 놓으면 에이전트가 안 되는 명령을 고른다. */
const LOCAL_ONLY = new Set([
  'pitter-3d',
  'pitter-browser',
  'pitter-capture',
  'pitter-design',
  'pitter-tools',
  'pitter-video',
])

/** 앱에 든 명령 폴더에서 다른 기기에 줄 파일을 읽는다. */
export function readInstallFiles(dir: string): InstallFiles {
  const read = (path: string) => readFileSync(join(dir, path), 'utf8')
  const skills = readdirSync(join(dir, 'stubs')).filter((s) => !LOCAL_ONLY.has(s))
  const paths = ['krill.mjs', ...skills.flatMap((s) => [`skills/${s}.md`, `stubs/${s}/SKILL.md`])].sort()
  // 다른 기기의 명령은 본문을 krill.mjs라는 이름으로만 받는다(cli의 install.ts).
  const files = Object.fromEntries(paths.map((p) => [p, read(p === 'krill.mjs' ? 'pitter.mjs' : p)]))
  const version = createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 16)
  return { bundle: { version, files }, sh: read('install.sh'), ps1: read('install.ps1') }
}
