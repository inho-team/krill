import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { hostBinary } from './helpers.js'

/** 시험에 쓸 호스트가 없으면 orca 고정 커밋에서 빌드한다. */
export default function setup(): void {
  if (existsSync(hostBinary)) return
  const script = fileURLToPath(new URL('../scripts/build-host.mjs', import.meta.url))
  execFileSync(process.execPath, [script], { stdio: 'inherit' })
}
