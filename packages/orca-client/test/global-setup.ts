import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/** Rebuilds the orca bundle (out/orca.mjs) before the tests, so that a stale bundle is not used after src/orca.ts changes. */
export default function setup(): void {
  const root = fileURLToPath(new URL('..', import.meta.url))
  execFileSync(process.execPath, ['scripts/bundle.mjs'], { cwd: root, stdio: 'ignore' })
}
