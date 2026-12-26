import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig, sceneFolder, sceneShot } from './helpers.js'

const BASE = 'http://127.0.0.1:47800/cli/v1/scenes'

test('save: sends the files in the folder and skips hidden files', async () => {
  const r = rig()
  const dir = sceneFolder(r.dir)
  writeFileSync(join(dir, '.DS_Store'), 'x')
  expect(await run(['scene', 'save', dir], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: BASE }])
  expect(Object.keys((r.calls[0]!.body as { files: object }).files)).toEqual(['lib/a.js', 'scene.json'])
  expect(r.out()).toBe(
    'Uploaded: pangyo-snow version 2. Check the picture and errors with pitter scene shot pangyo-snow.\n',
  )
})

test('save: does not send links or folders that break the rules', async () => {
  const r = rig()
  const dir = sceneFolder(r.dir)
  symlinkSync('/etc/hosts', join(dir, 'hosts.json'))
  expect(await run(['scene', 'save', dir], r.io)).toBe(1)
  expect(r.err()).toContain('Links cannot be uploaded: hosts.json')
  const bad = rig()
  expect(await run(['scene', 'save', sceneFolder(bad.dir, { 'main.js': '' })], bad.io)).toBe(1)
  expect(bad.err()).toContain('scene.json is missing')
  expect([...r.calls, ...bad.calls]).toEqual([])
})

test('shot: sends the position and writes the picture', async () => {
  const r = rig()
  const out = join(r.dir, 'a.png')
  expect(await run(['scene', 'shot', 'pangyo-snow', '--view', '470,-160.6,270,80,-20', '--out', out], r.io)).toBe(0)
  expect(r.calls[0]).toMatchObject({
    url: `${BASE}/pangyo-snow/shot`,
    body: { view: { x: 470, z: -160.6, heading: 270, height: 80, pitch: -20 } },
  })
  expect(readFileSync(out, 'utf8')).toBe('PNG')
  expect(r.out()).toBe(`Image: ${out}\nVersion: 2\nFrames per second: 60\n`)
})

test('shot: when the scene reported an error, writes no picture and exits with 1. The picture is not put in the JSON', async () => {
  const r = rig({ reply: { ...sceneShot, ready: false, fps: null, error: 'x is not\ndefined' } })
  const out = join(r.dir, 'a.png')
  expect(await run(['scene', 'shot', 'snow', '--out', out], r.io)).toBe(1)
  expect(r.out()).toContain('! x is not')
  const j = rig()
  expect(await run(['scene', 'shot', 'snow', '--out', out, '--json'], j.io)).toBe(0)
  expect(JSON.parse(j.out())).toEqual({ n: 2, error: null, ready: true, fps: 59.7, path: out })
})

test.each(['1,2', '1,2,x', '1,2,3,4,5,6', '1,,3', '1,2,3,0'])('not a position to shoot from: %s', async (view) => {
  const r = rig()
  expect(await run(['scene', 'shot', 'snow', '--view', view], r.io)).toBe(2)
  expect(r.calls).toEqual([])
})

test('pull: writes only to an empty place, and does not write files that point outside the folder', async () => {
  const r = rig()
  const to = join(r.dir, 'got')
  expect(await run(['scene', 'pull', 'pangyo-snow', '--to', to, '--version', '2'], r.io)).toBe(0)
  expect(r.calls[0]!.url).toBe(`${BASE}/pangyo-snow/files?n=2`)
  expect(readFileSync(join(to, 'lib', 'a.js'), 'utf8')).toBe('export {}')
  expect(await run(['scene', 'pull', 'pangyo-snow', '--to', to], r.io)).toBe(1)
  expect(r.err()).toContain('is not empty')
  const evil = rig({ reply: { name: 'snow', n: 1, files: { '../../x.json': 'e30=' } } })
  mkdirSync(join(evil.dir, 'a'))
  expect(await run(['scene', 'pull', 'snow', '--to', join(evil.dir, 'a', 'b')], evil.io)).toBe(1)
  expect(evil.err()).toContain('Path not allowed')
})

test('list, unknown commands and other devices', async () => {
  const r = rig()
  expect(await run(['scene', 'list'], r.io)).toBe(0)
  expect(r.out()).toBe('pangyo-snow  version 2  Pangyo\n')
  expect(await run(['scene', 'delete', 'x'], rig().io)).toBe(2)
  const far = rig()
  far.io.env.PITTER_CONNECTION = '/x'
  expect(await run(['scene', 'list'], far.io)).toBe(1)
  expect(far.err()).toContain('commands work only on the computer that has the Pitter app')
})
