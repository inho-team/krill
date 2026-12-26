import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'
import { bundleApp } from '../scripts/bundle.mjs'
import { driverFiles, hostBinary, root } from './helpers.js'

/** If the host for the tests is missing, builds it from the pinned orca commit, and bundles the driver that runs as a separate process. */
export default async function setup(): Promise<void> {
  if (!existsSync(hostBinary)) {
    execFileSync(process.execPath, [join(root, 'scripts/build-host.mjs')], { stdio: 'inherit' })
  }
  await bundleApp()
  await build({
    entryPoints: [join(root, 'test/driver.ts')],
    outfile: driverFiles.script,
    bundle: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'error',
  })
}
