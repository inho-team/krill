import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { videoEnginePath } from '../src/video-engine.js'

// main(out/main.mjs)이 보는 자기 폴더와 같게 잡는다.
const here = fileURLToPath(new URL('../out/', import.meta.url))
const desktopDir = fileURLToPath(new URL('..', import.meta.url))
const built = resolve(desktopDir, '../../packages/video-engine/out/bin/vengine')

test('개발 실행은 저장소에서 빌드한 엔진을 쓴다', () => {
  expect(videoEnginePath({ packaged: false, resourcesPath: '/nowhere', here })).toBe(built)
})

test('설치본은 main이 찾는 자리에 빌드한 엔진을 싣는다(맥 앱에만)', () => {
  const yml = readFileSync(join(desktopDir, 'electron-builder.yml'), 'utf8')
  const mac = yml.slice(yml.indexOf('\nmac:'), yml.indexOf('\nwin:'))
  const entries = [...mac.matchAll(/- from: (\S+)\s+to: (\S+)/g)].map((m) => ({ from: m[1]!, to: m[2]! }))
  const resources = '/Applications/Pitter.app/Contents/Resources'
  const packaged = videoEnginePath({ packaged: true, resourcesPath: resources, here })
  const entry = entries.find((e) => join(resources, e.to) === packaged)
  expect(entry, `mac.extraResources에 ${packaged}로 가는 항목이 없다`).toBeDefined()
  expect(resolve(desktopDir, entry!.from)).toBe(built)
})

test('설치본을 만드는 명령은 엔진을 먼저 빌드한다', () => {
  const build = 'packages/video-engine/scripts/build.mjs'
  const pkg = JSON.parse(readFileSync(join(desktopDir, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
  expect(pkg.scripts.dist).toContain(build)
  expect(readFileSync(join(desktopDir, 'scripts/dist-mac.sh'), 'utf8')).toContain(build)
  // Windows 설치본은 원격 창이라 엔진을 넣지 않는다.
  expect(pkg.scripts['dist:win']).not.toContain(build)
})
