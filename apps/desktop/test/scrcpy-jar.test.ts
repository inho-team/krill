import { SCRCPY_JAR_SHA256 } from '@pitter/server'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { scrcpyJarPath } from '../src/scrcpy-jar.js'

// main(out/main.mjs)이 보는 자기 폴더와 같게 잡는다.
const here = fileURLToPath(new URL('../out/', import.meta.url))
const desktopDir = fileURLToPath(new URL('..', import.meta.url))
const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')

test('unpackaged run reads the vendor jar with the pinned hash', () => {
  const path = scrcpyJarPath({ packaged: false, resourcesPath: '/nowhere', here })
  expect(sha(path)).toBe(SCRCPY_JAR_SHA256)
})

test('packaged app ships the jar where main looks for it', () => {
  // electron-builder.yml의 extraResources 한 줄이 jar를 자원 폴더로 옮긴다. 그 `to`가 main이 찾는 경로와 같아야 한다.
  const yml = readFileSync(join(desktopDir, 'electron-builder.yml'), 'utf8')
  const entries = [...yml.matchAll(/- from: (\S+)\s+to: (\S+)/g)].map((m) => ({ from: m[1]!, to: m[2]! }))
  const resources = '/Applications/Pitter.app/Contents/Resources'
  const packaged = scrcpyJarPath({ packaged: true, resourcesPath: resources, here })
  const entry = entries.find((e) => join(resources, e.to) === packaged)
  expect(entry, `extraResources에 ${packaged}로 가는 항목이 없다`).toBeDefined()
  // 옮길 원본은 고정 해시의 jar다.
  expect(sha(resolve(desktopDir, entry!.from))).toBe(SCRCPY_JAR_SHA256)
})
