import { SCRCPY_JAR_SHA256 } from '@pitter/server'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { scrcpyJarPath } from '../src/scrcpy-jar.js'

// Set to the same own folder that main (out/main.mjs) sees.
const here = fileURLToPath(new URL('../out/', import.meta.url))
const desktopDir = fileURLToPath(new URL('..', import.meta.url))
const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')

test('unpackaged run reads the vendor jar with the pinned hash', () => {
  const path = scrcpyJarPath({ packaged: false, resourcesPath: '/nowhere', here })
  expect(sha(path)).toBe(SCRCPY_JAR_SHA256)
})

test('packaged app ships the jar where main looks for it', () => {
  // One extraResources line in electron-builder.yml moves the jar to the resources folder. Its `to` must equal the path main looks for.
  const yml = readFileSync(join(desktopDir, 'electron-builder.yml'), 'utf8')
  const entries = [...yml.matchAll(/- from: (\S+)\s+to: (\S+)/g)].map((m) => ({ from: m[1]!, to: m[2]! }))
  const resources = '/Applications/Pitter.app/Contents/Resources'
  const packaged = scrcpyJarPath({ packaged: true, resourcesPath: resources, here })
  const entry = entries.find((e) => join(resources, e.to) === packaged)
  expect(entry, `extraResources has no entry going to ${packaged}`).toBeDefined()
  // The source file is the jar with the pinned hash.
  expect(sha(resolve(desktopDir, entry!.from))).toBe(SCRCPY_JAR_SHA256)
})
