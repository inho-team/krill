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
    title: '환불',
    original: { bytes: bytes('환불은 3일 걸린다.'), ext: 'md' },
  })
  await o.folder.finish(source.id, { text: '환불은 3일 걸린다.' })
  return { ...o, topic, note: o.folder.source(source.id), dir: join(o.root, '결제 업무', 'sources', source.id) }
}

test('폴더가 없으면 읽기만 할 때는 만들지 않는다', async () => {
  const { folder, root } = await opened()
  expect(folder.topics()).toEqual([])
  expect(existsSync(root)).toBe(false)
})

test('폴더만 있으면 주제와 자료 목록, 글, 원본을 그대로 다시 읽는다', async () => {
  const { folder, root, topic, note } = await withNote()
  await folder.updateTopic(topic.id, { ai: false })
  await folder.setAi(note.id, false)
  const { source: lost } = await folder.add({ topicId: topic.id, kind: 'web', title: 'x', url: 'https://a.test/' })
  await folder.fail(lost.id, 'blocked')

  const again = (await opened(root)).folder
  expect(again.topics()).toEqual(folder.topics())
  expect(again.sources()).toEqual(folder.sources())
  expect(again.source(lost.id)).toMatchObject({ status: 'unreadable', reason: 'blocked' })
  expect(await again.text(note.id)).toBe('환불은 3일 걸린다.')
  expect((await again.original(note.id)).toString()).toBe('환불은 3일 걸린다.')
  expect(again.sendable(again.source(note.id))).toBe(false)
})

test('쓰다 만 자료와 지우다 만 자료를 켤 때 치운다', async () => {
  const { root, dir } = await withNote()
  const sources = join(dir, '..')
  for (const name of ['.adding-half0001', '.removing-half0002']) {
    mkdirSync(join(sources, name))
    writeFileSync(join(sources, name, 'original.pdf'), '반만')
  }
  mkdirSync(join(root, '.adding-topic001'))
  const { folder } = await opened(root)
  expect(folder.sources()).toHaveLength(1)
  expect(readdirSync(sources)).toHaveLength(1)
  expect(readdirSync(root)).toEqual(['결제 업무'])
})

test('읽지 못하는 자료는 지우지 않고 따로 알린다', async () => {
  const { root, dir } = await withNote()
  writeFileSync(join(dir, 'source.json'), '{ 깨짐')
  const { folder } = await opened(root)
  expect(folder.sources()).toEqual([])
  expect(folder.broken).toHaveLength(1)
  expect(existsSync(join(dir, 'text.md'))).toBe(true)
})

test('폴더를 벗어나거나 숨는 이름, 이미 있는 이름을 받지 않는다', async () => {
  const { folder, root } = await withNote()
  for (const name of ['..', '../밖', '/tmp/밖', '.숨김', 'a\nb', ''])
    await expect(folder.createTopic({ name, kind: 'dev' }), JSON.stringify(name)).rejects.toThrow()
  await expect(folder.createTopic({ name: '결제 업무'.normalize('NFD'), kind: 'dev' })).rejects.toThrow(/이미 있다/)
  const api = await folder.createTopic({ name: 'Api', kind: 'dev' })
  await expect(folder.createTopic({ name: 'API', kind: 'dev' })).rejects.toThrow(/이미 있다/)
  // 자기 이름의 대소문자는 바꿀 수 있다.
  await folder.updateTopic(api.id, { name: 'API' })
  expect(readdirSync(root).sort()).toEqual(['API', '결제 업무'].sort())
  expect(readdirSync(join(root, '..'))).toHaveLength(1)
})

test('주제 이름을 바꿔도 자료를 읽는다', async () => {
  const { folder, topic, note } = await withNote()
  await folder.updateTopic(topic.id, { name: '정산' })
  expect(await folder.text(note.id)).toContain('환불')
})

test.skipIf(windows)('링크를 따라 지식 폴더 밖으로 나가지 않는다', async () => {
  const { folder, root, dir, note } = await withNote()
  const outside = join(root, '..', '밖')
  mkdirSync(join(outside, 'sources'), { recursive: true })
  writeFileSync(join(outside, '비밀.txt'), '비밀')
  writeFileSync(join(outside, 'topic.json'), readFileSync(join(dir, '../../topic.json')))
  symlinkSync(outside, join(root, '링크 주제'))
  symlinkSync(outside, join(dir, '..', 'linked01'))
  const again = (await opened(root)).folder
  expect(again.topics()).toHaveLength(1)
  expect(again.sources()).toHaveLength(1)

  rmSync(join(dir, 'text.md'))
  symlinkSync(join(outside, '비밀.txt'), join(dir, 'text.md'))
  await expect(folder.text(note.id)).rejects.toThrow()
  // 다시 쓰면 링크가 가리키는 파일이 아니라 링크 자리를 바꾼다.
  await folder.finish(note.id, { text: '새 글' })
  expect(readFileSync(join(outside, '비밀.txt'), 'utf8')).toBe('비밀')
  await folder.remove(note.id)
  expect(existsSync(join(outside, '비밀.txt'))).toBe(true)
})

test('같은 주제에 같은 파일을 넣으면 있던 자료를 알린다', async () => {
  const { folder, topic, note } = await withNote()
  const original = { bytes: bytes('환불은 3일 걸린다.'), ext: 'md' }
  const again = await folder.add({ topicId: topic.id, kind: 'text', title: '다른 제목', original })
  expect(again).toMatchObject({ duplicate: true, source: { id: note.id } })
  const other = await folder.createTopic({ name: '다른 주제', kind: 'dev' })
  expect((await folder.add({ topicId: other.id, kind: 'text', title: 'x', original })).duplicate).toBe(false)
})

test('같은 주소의 본문이 바뀌면 새 판으로 잇고, 그대로면 늘리지 않는다', async () => {
  const { folder, topic } = await withNote()
  const url = 'https://example.test/refund'
  const fetched = async (text: string) => {
    const { source } = await folder.add({ topicId: topic.id, kind: 'web', title: url, url })
    return folder.finish(source.id, { text, title: '환불 안내', original: { bytes: bytes(text), ext: 'html' } })
  }
  const first = (await fetched('3일')).source
  expect(first).toMatchObject({ title: '환불 안내', original: 'original.html' })
  await folder.setAi(first.id, false)
  expect(await fetched('3일')).toMatchObject({ duplicate: true, source: { id: first.id } })
  const second = (await fetched('5일')).source
  // 앞 판을 AI에 보내지 않게 했으면 새 판도 그렇다.
  expect(second).toMatchObject({ replaces: first.id, ai: false })
  expect(folder.current(topic.id).filter((s) => s.url)).toEqual([second])
  expect(await folder.text(first.id)).toBe('3일')
  // 처음 내용으로 돌아가도 새 판이다.
  const third = (await fetched('3일')).source
  expect(third.replaces).toBe(second.id)
  // 지우면 앞 판까지 지운다.
  expect(await folder.remove(second.id)).toHaveLength(3)
  expect(folder.sources(topic.id)).toHaveLength(1)
})

test('받지 못한 주소를 다시 넣으면 그 자리에서 다시 읽는다', async () => {
  const { folder, topic } = await withNote()
  const input = { topicId: topic.id, kind: 'web' as const, title: 'x', url: 'https://example.test/' }
  const { source } = await folder.add(input)
  expect((await folder.add(input)).duplicate).toBe(true)
  await folder.fail(source.id, 'timeout')
  const again = await folder.add(input)
  expect(again).toMatchObject({ duplicate: false, source: { id: source.id, status: 'reading' } })
  expect(again.source.reason).toBeUndefined()
})

test('주제를 지워도 사용자가 따로 둔 파일은 남긴다', async () => {
  const { folder, root, topic } = await withNote()
  writeFileSync(join(root, '결제 업무', '내 메모.md'), '메모')
  await folder.removeTopic(topic.id)
  expect(folder.topics()).toEqual([])
  expect(folder.sources()).toEqual([])
  expect(readdirSync(join(root, '결제 업무'))).toEqual(['내 메모.md'])
  expect((await opened(root)).folder.topics()).toEqual([])
})

test('한꺼번에 같은 파일을 넣어도 하나만 생긴다', async () => {
  const { folder, topic } = await withNote()
  const original = { bytes: bytes('같은 글'), ext: 'txt' }
  const all = await Promise.all(
    Array.from({ length: 5 }, () => folder.add({ topicId: topic.id, kind: 'text', title: 'x', original })),
  )
  expect(all.filter((a) => !a.duplicate)).toHaveLength(1)
  expect(folder.sources(topic.id)).toHaveLength(2)
})
