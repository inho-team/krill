import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { KnowledgeFolder } from '../src/knowledge/folder.js'

const bytes = (text: string) => new TextEncoder().encode(text)
const windows = process.platform === 'win32'

function temp() {
  const base = mkdtempSync(join(tmpdir(), 'pitter-knowledge-'))
  onTestFinished(() => rmSync(base, { recursive: true, force: true }))
  return base
}

async function opened(root = join(temp(), '지식')) {
  let at = 0
  const folder = new KnowledgeFolder(root, () => ++at)
  await folder.load()
  return { folder, root }
}

async function withNote() {
  const o = await opened()
  const topic = await o.folder.createTopic({ name: '결제 업무', kind: 'dev' })
  const { source } = await o.folder.add({
    topicId: topic.id,
    kind: 'text',
    title: 'Refund',
    original: { bytes: bytes('A refund takes 3 days.'), ext: 'md' },
  })
  await o.folder.finish(source.id, { text: 'A refund takes 3 days.' })
  return { ...o, topic, note: o.folder.source(source.id), dir: join(o.root, '결제 업무', 'sources', source.id) }
}

test('without the folder, just reading does not create it', async () => {
  const { folder, root } = await opened()
  expect(folder.topics()).toEqual([])
  expect(existsSync(root)).toBe(false)
})

test('with only the folder, reads the topics, the source list, the texts and the originals again as they were', async () => {
  const { folder, root, topic, note } = await withNote()
  await folder.updateTopic(topic.id, { ai: false })
  await folder.setAi(note.id, false)
  const { source: lost } = await folder.add({ topicId: topic.id, kind: 'web', title: 'x', url: 'https://a.test/' })
  await folder.fail(lost.id, 'blocked')

  const again = (await opened(root)).folder
  expect(again.topics()).toEqual(folder.topics())
  expect(again.sources()).toEqual(folder.sources())
  expect(again.source(lost.id)).toMatchObject({ status: 'unreadable', reason: 'blocked' })
  expect(await again.text(note.id)).toBe('A refund takes 3 days.')
  expect((await again.original(note.id)).toString()).toBe('A refund takes 3 days.')
  expect(again.sendable(again.source(note.id))).toBe(false)
})

test('clears half-written and half-deleted sources at startup', async () => {
  const { root, dir } = await withNote()
  const sources = join(dir, '..')
  for (const name of ['.adding-half0001', '.removing-half0002']) {
    mkdirSync(join(sources, name))
    writeFileSync(join(sources, name, 'original.pdf'), 'only half')
  }
  mkdirSync(join(root, '.adding-topic001'))
  const { folder } = await opened(root)
  expect(folder.sources()).toHaveLength(1)
  expect(readdirSync(sources)).toHaveLength(1)
  expect(readdirSync(root)).toEqual(['결제 업무'])
})

test('does not delete a source it cannot read, and reports it separately', async () => {
  const { root, dir } = await withNote()
  writeFileSync(join(dir, 'source.json'), '{ broken')
  const { folder } = await opened(root)
  expect(folder.sources()).toEqual([])
  expect(folder.broken).toHaveLength(1)
  expect(existsSync(join(dir, 'text.md'))).toBe(true)
})

test('refuses names that leave the folder or hide, and names that already exist', async () => {
  const { folder, root } = await withNote()
  for (const name of ['..', '../outside', '/tmp/outside', '.hidden', 'a\nb', ''])
    await expect(folder.createTopic({ name, kind: 'dev' }), JSON.stringify(name)).rejects.toThrow()
  await expect(folder.createTopic({ name: '결제 업무'.normalize('NFD'), kind: 'dev' })).rejects.toThrow(/already/)
  const api = await folder.createTopic({ name: 'Api', kind: 'dev' })
  await expect(folder.createTopic({ name: 'API', kind: 'dev' })).rejects.toThrow(/already/)
  // The letter case of its own name can be changed.
  await folder.updateTopic(api.id, { name: 'API' })
  expect(readdirSync(root).sort()).toEqual(['API', '결제 업무'].sort())
  expect(readdirSync(join(root, '..'))).toHaveLength(1)
})

test('reads the sources even after the topic is renamed', async () => {
  const { folder, topic, note } = await withNote()
  await folder.updateTopic(topic.id, { name: 'Settlement' })
  expect(await folder.text(note.id)).toContain('refund')
})

test.skipIf(windows)('does not follow a link out of the knowledge folder', async () => {
  const { folder, root, dir, note } = await withNote()
  const outside = join(root, '..', 'outside')
  mkdirSync(join(outside, 'sources'), { recursive: true })
  writeFileSync(join(outside, 'secret.txt'), 'secret')
  writeFileSync(join(outside, 'topic.json'), readFileSync(join(dir, '../../topic.json')))
  symlinkSync(outside, join(root, 'linked topic'))
  symlinkSync(outside, join(dir, '..', 'linked01'))
  const again = (await opened(root)).folder
  expect(again.topics()).toHaveLength(1)
  expect(again.sources()).toHaveLength(1)

  rmSync(join(dir, 'text.md'))
  symlinkSync(join(outside, 'secret.txt'), join(dir, 'text.md'))
  await expect(folder.text(note.id)).rejects.toThrow()
  // Writing again replaces the link itself, not the file it points to.
  await folder.finish(note.id, { text: 'New text' })
  expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('secret')
  await folder.remove(note.id)
  expect(existsSync(join(outside, 'secret.txt'))).toBe(true)
})

test('adding the same file to the same topic tells about the existing source', async () => {
  const { folder, topic, note } = await withNote()
  const original = { bytes: bytes('A refund takes 3 days.'), ext: 'md' }
  const again = await folder.add({ topicId: topic.id, kind: 'text', title: 'Another title', original })
  expect(again).toMatchObject({ duplicate: true, source: { id: note.id } })
  const other = await folder.createTopic({ name: 'Another topic', kind: 'dev' })
  expect((await folder.add({ topicId: other.id, kind: 'text', title: 'x', original })).duplicate).toBe(false)
})

test('when the body at the same address changes it continues as a new version, and nothing is added when it is the same', async () => {
  const { folder, topic } = await withNote()
  const url = 'https://example.test/refund'
  const fetched = async (text: string) => {
    const { source } = await folder.add({ topicId: topic.id, kind: 'web', title: url, url })
    return folder.finish(source.id, { text, title: 'Refund guide', original: { bytes: bytes(text), ext: 'html' } })
  }
  const first = (await fetched('3 days')).source
  expect(first).toMatchObject({ title: 'Refund guide', original: 'original.html' })
  await folder.setAi(first.id, false)
  expect(await fetched('3 days')).toMatchObject({ duplicate: true, source: { id: first.id } })
  const second = (await fetched('5 days')).source
  // If the earlier version was not to be sent to the AI, neither is the new one.
  expect(second).toMatchObject({ replaces: first.id, ai: false })
  expect(folder.current(topic.id).filter((s) => s.url)).toEqual([second])
  expect(await folder.text(first.id)).toBe('3 days')
  // Going back to the first content is still a new version.
  const third = (await fetched('3 days')).source
  expect(third.replaces).toBe(second.id)
  // Deleting also deletes the earlier versions.
  expect(await folder.remove(second.id)).toHaveLength(3)
  expect(folder.sources(topic.id)).toHaveLength(1)
})

test('adding an address again that could not be fetched reads it again in place', async () => {
  const { folder, topic } = await withNote()
  const input = { topicId: topic.id, kind: 'web' as const, title: 'x', url: 'https://example.test/' }
  const { source } = await folder.add(input)
  expect((await folder.add(input)).duplicate).toBe(true)
  await folder.fail(source.id, 'timeout')
  const again = await folder.add(input)
  expect(again).toMatchObject({ duplicate: false, source: { id: source.id, status: 'reading' } })
  expect(again.source.reason).toBeUndefined()
})

test('deleting a topic leaves files the user put there separately', async () => {
  const { folder, root, topic } = await withNote()
  writeFileSync(join(root, '결제 업무', 'my notes.md'), 'notes')
  await folder.removeTopic(topic.id)
  expect(folder.topics()).toEqual([])
  expect(folder.sources()).toEqual([])
  expect(readdirSync(join(root, '결제 업무'))).toEqual(['my notes.md'])
  expect((await opened(root)).folder.topics()).toEqual([])
})

test('adding the same file many times at once creates only one', async () => {
  const { folder, topic } = await withNote()
  const original = { bytes: bytes('same text'), ext: 'txt' }
  const all = await Promise.all(
    Array.from({ length: 5 }, () => folder.add({ topicId: topic.id, kind: 'text', title: 'x', original })),
  )
  expect(all.filter((a) => !a.duplicate)).toHaveLength(1)
  expect(folder.sources(topic.id)).toHaveLength(2)
})
