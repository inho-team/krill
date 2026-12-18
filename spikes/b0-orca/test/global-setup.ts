import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/** 시험 전에 orca 묶음(out/orca.mjs)을 다시 만든다. src/orca.ts가 바뀌어도 낡은 묶음을 쓰지 않게. */
export default function setup(): void {
  const root = fileURLToPath(new URL('..', import.meta.url))
  execFileSync(process.execPath, ['scripts/bundle-report.mjs'], { cwd: root, stdio: 'ignore' })
}
