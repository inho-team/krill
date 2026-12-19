import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'
import { bundleApp } from '../scripts/bundle.mjs'
import { driverFiles, hostBinary, root } from './helpers.js'

/** 시험에 쓸 호스트가 없으면 orca 고정 커밋에서 빌드하고, 별도 프로세스로 띄울 드라이버를 묶는다. */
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
