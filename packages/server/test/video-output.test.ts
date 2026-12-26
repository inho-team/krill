import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Hono } from 'hono'
import { expect, test } from 'vitest'
import { mountVideoFileRoute } from '../src/video/video-routes.js'
import { outputs, setup } from './fake-video.js'

test('without sentence WAVs, the precise check and the render start name the files, while writing a draft is allowed', async () => {
  const t = setup()
  const episode = t.episode
  writeFileSync(episode, JSON.stringify({ lines: [{ id: 'intro' }, { id: 'n02' }] }))
  for (const deep of [false, true]) {
    const checking = t.video.check({ episode, deep })
    const child = t.children.at(-1)!
    child.stdout.write(JSON.stringify({ ok: true, audio: 'none', warnings: [{ code: 'no_audio', message: 'none' }] }))
    await child.exit(0)
    const result = await checking
    expect(result.ok).toBe(!deep)
    if (deep) {
      expect(result.errors[0]?.message).toContain('intro.wav, n02.wav')
      expect(result.warnings).toEqual([])
    }
  }
  expect(() => t.video.create({ kind: 'render', episode })).toThrow(/intro\.wav/)
  expect(t.video.list()).toEqual([])
  const audio = join(t.dir, 'draft', 'audio')
  mkdirSync(audio, { recursive: true })
  for (const name of ['intro.wav', 'n02.wav']) writeFileSync(join(audio, name), '')
  expect(t.video.create({ kind: 'render', episode, audio }).status).toBe('running')
})

test('in the relative voice folder of an episode only missing sentences are told, and a silent episode without sentences is not blocked', async () => {
  const t = setup()
  const episode = t.episode
  const dir = join(dirname(episode), 'takes')
  mkdirSync(dir)
  writeFileSync(join(dir, 'n01.wav'), '')
  writeFileSync(episode, JSON.stringify({ audio_dir: 'takes', lines: [{ id: 'n01' }, { id: 'n02' }] }))
  const checking = t.video.check({ episode, deep: true })
  t.children[0]!.stdout.write(
    JSON.stringify({ ok: false, audio: 'partial', errors: [{ code: 'missing_audio', message: 'n02' }] }),
  )
  await t.children[0]!.exit(2)
  const { errors } = await checking
  expect(errors).toHaveLength(1)
  expect(errors[0]?.message).toContain('n02.wav')
  expect(errors[0]?.message).not.toContain('n01.wav')
  writeFileSync(join(dir, 'n02.wav'), '')
  expect(t.video.create({ kind: 'render', episode }).status).toBe('running')
  writeFileSync(episode, JSON.stringify({ lines: [] }))
  expect(t.video.create({ kind: 'render', episode }).status).toBe('queued')
})

test('two jobs keep separate links, sizes and side files even when a default render waits in the same folder', async () => {
  const t = setup()
  const app = new Hono()
  mountVideoFileRoute(app, t.video)
  const first = t.video.create({ kind: 'render', episode: t.episode })
  const second = t.video.create({ kind: 'render', episode: t.episode })
  const original = t.children[0]!.args[4]!
  outputs(original)
  await t.children[0]!.exit(0)
  const oldLink = t.video.link(first.id, 'out.mp4').url
  const oldCaption = t.video.link(first.id, 'out.srt').url
  const other = t.children[1]!.args[4]!
  expect(other).not.toBe(original)
  writeFileSync(other, 'SECOND')
  writeFileSync(other.replace(/\.mp4$/, '.srt'), 'new caption')
  await t.children[1]!.exit(0)
  const verify = async (url: string, expected: string) => {
    const res = await app.request(url)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-length')).toBe(String(expected.length))
    expect(await res.text()).toBe(expected)
  }
  await verify(oldLink, 'MP4-BYTES-0123456789')
  await verify(oldCaption, '1\n')
  await verify(t.video.link(first.id, 'out.mp4').url, 'MP4-BYTES-0123456789')
  expect(first.outputs?.[0]?.bytes).toBe(20)
  expect(second.outputs?.[0]?.bytes).toBe(6)
  await verify(t.video.link(second.id, second.outputs![0]!.name).url, 'SECOND')
  const restored = setup({ store: t.store })
  const restoredApp = new Hono()
  mountVideoFileRoute(restoredApp, restored.video)
  const link = restored.video.link(first.id, 'out.mp4').url
  expect(await (await restoredApp.request(link)).text()).toBe('MP4-BYTES-0123456789')
})

test('a default publish render skips existing side files, and an output path given explicitly is used as is', async () => {
  const t = setup()
  const dir = dirname(t.episode)
  const target = join(dir, 'out.publish.mp4')
  writeFileSync(join(dir, 'out.publish.mix.wav'), 'keep')
  t.video.create({ kind: 'render', episode: t.episode, final: true })
  expect(t.children[0]!.args[4]).not.toBe(target)
  expect(t.children[0]!.args).toContain('--no-page-numbers')
  await t.children[0]!.exit(0)
  writeFileSync(target, 'existing')
  t.video.create({ kind: 'render', episode: t.episode, final: true, out: target })
  expect(t.children[1]!.args[4]).toBe(target)
})

test('the original and reissued addresses of the first render still point to the first file after the next default render', async () => {
  const t = setup()
  const request = { kind: 'render', episode: t.episode } as const
  const first = t.video.create(request)
  writeFileSync(t.children[0]!.args[4]!, 'FIRST')
  await t.children[0]!.exit(0)
  const link = () => t.video.link(first.id, 'out.mp4').url.split('/').at(-1)!
  const before = link()
  const second = t.video.create(request)
  writeFileSync(t.children[1]!.args[4]!, 'SECOND OUTPUT')
  await t.children[1]!.exit(0)
  expect(second.out).toBe(join(dirname(t.episode), 'out-2.mp4'))
  expect(first.outputs).toEqual([{ name: 'out.mp4', bytes: 5 }])
  expect(second.outputs).toEqual([{ name: 'out-2.mp4', bytes: 13 }])
  for (const token of [before, link()]) expect(readFileSync(t.video.linked(token)!, 'utf8')).toBe('FIRST')
})
