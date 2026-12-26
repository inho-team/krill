import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/** Rebuilds the orca bundle (out/orca.mjs) before the tests, so that an outdated bundle is not used when src/orca.ts changes. */
export default function setup(): void {
  const root = fileURLToPath(new URL('..', import.meta.url))
  execFileSync(process.execPath, ['scripts/bundle-report.mjs'], { cwd: root, stdio: 'ignore' })
}
