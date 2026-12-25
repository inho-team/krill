import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig, sceneFolder, sceneShot } from './helpers.js'

const BASE = 'http://127.0.0.1:47800/cli/v1/scenes'

test('올리기: 폴더의 파일을 보내고, 숨은 파일은 건너뛴다', async () => {
  const r = rig()
  const dir = sceneFolder(r.dir)
  writeFileSync(join(dir, '.DS_Store'), 'x')
  expect(await run(['scene', 'save', dir], r.io)).toBe(0)
  expect(r.calls).toMatchObject([{ method: 'POST', url: BASE }])
  expect(Object.keys((r.calls[0]!.body as { files: object }).files)).toEqual(['lib/a.js', 'scene.json'])
  expect(r.out()).toBe('올림: pangyo-snow 2판. pitter scene shot pangyo-snow 으로 화면과 오류를 확인한다.\n')
})

test('올리기: 링크와 규칙에 어긋난 폴더는 보내지 않는다', async () => {
  const r = rig()
  const dir = sceneFolder(r.dir)
  symlinkSync('/etc/hosts', join(dir, 'hosts.json'))
  expect(await run(['scene', 'save', dir], r.io)).toBe(1)
  expect(r.err()).toContain('링크는 올릴 수 없다: hosts.json')
  const bad = rig()
  expect(await run(['scene', 'save', sceneFolder(bad.dir, { 'main.js': '' })], bad.io)).toBe(1)
  expect(bad.err()).toContain('scene.json이 없다')
  expect([...r.calls, ...bad.calls]).toEqual([])
})

test('찍기: 자리를 보내고 그림을 쓴다', async () => {
  const r = rig()
  const out = join(r.dir, 'a.png')
  expect(await run(['scene', 'shot', 'pangyo-snow', '--view', '470,-160.6,270,80,-20', '--out', out], r.io)).toBe(0)
  expect(r.calls[0]).toMatchObject({
    url: `${BASE}/pangyo-snow/shot`,
    body: { view: { x: 470, z: -160.6, heading: 270, height: 80, pitch: -20 } },
  })
  expect(readFileSync(out, 'utf8')).toBe('PNG')
  expect(r.out()).toBe(`그림: ${out}\n판: 2\n초당 화면: 60\n`)
})

test('찍기: 장면이 오류를 냈으면 그림을 쓰고 1을 낸다. JSON에 그림을 담지 않는다', async () => {
  const r = rig({ reply: { ...sceneShot, ready: false, fps: null, error: 'x is not\ndefined' } })
  const out = join(r.dir, 'a.png')
  expect(await run(['scene', 'shot', 'snow', '--out', out], r.io)).toBe(1)
  expect(r.out()).toContain('! x is not')
  const j = rig()
  expect(await run(['scene', 'shot', 'snow', '--out', out, '--json'], j.io)).toBe(0)
  expect(JSON.parse(j.out())).toEqual({ n: 2, error: null, ready: true, fps: 59.7, path: out })
})

test.each(['1,2', '1,2,x', '1,2,3,4,5,6', '1,,3', '1,2,3,0'])('찍을 자리가 아니다: %s', async (view) => {
  const r = rig()
  expect(await run(['scene', 'shot', 'snow', '--view', view], r.io)).toBe(2)
  expect(r.calls).toEqual([])
})

test('받기: 빈 자리에만 쓰고, 폴더 밖을 가리키는 파일은 쓰지 않는다', async () => {
  const r = rig()
  const to = join(r.dir, 'got')
  expect(await run(['scene', 'pull', 'pangyo-snow', '--to', to, '--version', '2'], r.io)).toBe(0)
  expect(r.calls[0]!.url).toBe(`${BASE}/pangyo-snow/files?n=2`)
  expect(readFileSync(join(to, 'lib', 'a.js'), 'utf8')).toBe('export {}')
  expect(await run(['scene', 'pull', 'pangyo-snow', '--to', to], r.io)).toBe(1)
  expect(r.err()).toContain('비어 있지 않다')
  const evil = rig({ reply: { name: 'snow', n: 1, files: { '../../x.json': 'e30=' } } })
  mkdirSync(join(evil.dir, 'a'))
  expect(await run(['scene', 'pull', 'snow', '--to', join(evil.dir, 'a', 'b')], evil.io)).toBe(1)
  expect(evil.err()).toContain('받을 수 없는 경로')
})

test('목록과 모르는 명령, 다른 기기', async () => {
  const r = rig()
  expect(await run(['scene', 'list'], r.io)).toBe(0)
  expect(r.out()).toBe('pangyo-snow  2판  판교\n')
  expect(await run(['scene', 'delete', 'x'], rig().io)).toBe(2)
  const far = rig()
  far.io.env.PITTER_CONNECTION = '/x'
  expect(await run(['scene', 'list'], far.io)).toBe(1)
  expect(far.err()).toContain('Pitter 앱이 있는 컴퓨터에서만')
})
