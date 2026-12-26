import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { videoEnginePath } from '../src/video-engine.js'

// Set to the same own folder that main (out/main.mjs) sees.
const here = fileURLToPath(new URL('../out/', import.meta.url))
const desktopDir = fileURLToPath(new URL('..', import.meta.url))
const built = resolve(desktopDir, '../../packages/video-engine/out/bin/vengine')

test('development runs use the engine built in the repo', () => {
  expect(videoEnginePath({ packaged: false, resourcesPath: '/nowhere', here })).toBe(built)
})

test('the installed build carries the built engine where main looks for it (Mac app only)', () => {
  const yml = readFileSync(join(desktopDir, 'electron-builder.yml'), 'utf8')
  const mac = yml.slice(yml.indexOf('\nmac:'), yml.indexOf('\nwin:'))
  const entries = [...mac.matchAll(/- from: (\S+)\s+to: (\S+)/g)].map((m) => ({ from: m[1]!, to: m[2]! }))
  const resources = '/Applications/Pitter.app/Contents/Resources'
  const packaged = videoEnginePath({ packaged: true, resourcesPath: resources, here })
  const entry = entries.find((e) => join(resources, e.to) === packaged)
  expect(entry, `mac.extraResources has no entry going to ${packaged}`).toBeDefined()
  expect(resolve(desktopDir, entry!.from)).toBe(built)
})

test('the command that makes the installer builds the engine first', () => {
  const build = 'packages/video-engine/scripts/build.mjs'
  const pkg = JSON.parse(readFileSync(join(desktopDir, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
  expect(pkg.scripts.dist).toContain(build)
  expect(readFileSync(join(desktopDir, 'scripts/dist-mac.sh'), 'utf8')).toContain(build)
  // The Windows build is a remote window, so it does not include the engine.
  expect(pkg.scripts['dist:win']).not.toContain(build)
})
