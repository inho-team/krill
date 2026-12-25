import { build } from 'esbuild'
import electron from 'electron'
import { execFile } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, onTestFinished, test } from 'vitest'
import { knowledgeFiles } from '../src/knowledge.js'

// main(out/main.mjs)이 보는 자기 폴더와 같게 잡는다.
const here = fileURLToPath(new URL('../out/', import.meta.url))
const desktopDir = fileURLToPath(new URL('..', import.meta.url))
const server = resolve(desktopDir, '../../packages/server')
const built = knowledgeFiles({ packaged: false, resourcesPath: '/nowhere', here })

/** 묶은 파일을 의존성이 없는 폴더로 옮기고, 앱과 같이 Electron이 서버 코드로 부른다. 코드는 결과를 result에 둔다. */
async function run(code: string, bytes: Uint8Array = Buffer.alloc(0)): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-knowledge-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  for (const file of Object.values(built)) copyFileSync(file, join(dir, basename(file)))
  writeFileSync(join(dir, 'bytes'), bytes)
  await build({
    stdin: {
      contents: `import { readFileSync } from 'node:fs'
        import { KnowledgeFolder } from './src/knowledge/folder.ts'
        import { KnowledgeIndex } from './src/knowledge/index-client.ts'
        import { SourceReader } from './src/knowledge/reader-process.ts'
        const dir = ${JSON.stringify(dir)}
        const bytes = readFileSync('bytes')
        let result
        ${code}
        console.log(JSON.stringify(result))`,
      resolveDir: server,
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: join(dir, 'parent.mjs'),
  })
  const env = { ELECTRON_RUN_AS_NODE: '1' }
  const { stdout } = await promisify(execFile)(electron as unknown as string, ['parent.mjs'], { cwd: dir, env })
  return JSON.parse(stdout)
}
const read = ({ bytes, ...job }: { kind: string; bytes: Uint8Array; url?: string }) =>
  run(
    `result = await new SourceReader({ file: dir + '/reader.mjs' }).read({ ...${JSON.stringify(job)}, bytes })`,
    bytes,
  )

test('묶은 읽기 파일이 의존성 없는 폴더의 Electron에서 글꼴을 넣지 않은 한국어 PDF를 읽는다', async () => {
  const bytes = readFileSync(join(server, 'test/knowledge-pdf/korean.pdf'))
  expect(await read({ kind: 'pdf', bytes })).toMatchObject({
    ok: true,
    text: expect.stringContaining('배포 절차와 환불 절차를 적는다.'),
  })
})

test('묶은 읽기 파일이 웹 글과 EUC-KR 글을 읽는다', async () => {
  const html = '<html><head><title>안내</title></head><body><p>환불은 사흘 걸린다.</p></body></html>'
  expect(await read({ kind: 'web', bytes: Buffer.from(html), url: 'https://example.test/' })).toEqual({
    ok: true,
    title: '안내',
    text: '환불은 사흘 걸린다.',
  })
  expect(await read({ kind: 'text', bytes: Buffer.from([0xc8, 0xaf, 0xba, 0xd2]) })).toEqual({ ok: true, text: '환불' })
})

test('묶은 색인 스레드가 Electron에서 두 글자 낱말을 찾는다', async () => {
  const found = await run(`
    const folder = new KnowledgeFolder(dir + '/지식')
    const topic = await folder.createTopic({ name: '업무', kind: 'dev' })
    const original = { bytes: Buffer.from('환불은 사흘 걸린다.'), ext: 'txt' }
    const { source } = await folder.add({ topicId: topic.id, kind: 'text', title: '환불', original })
    await folder.finish(source.id, { text: '환불은 사흘 걸린다.' })
    const index = new KnowledgeIndex({ folder, worker: dir + '/index-worker.mjs', file: dir + '/k.db', log: console.error })
    await index.sync()
    result = [await index.search('사흘'), await index.forAi('환불이 며칠 걸려?', topic.id, 12)].map((h) => h[0]?.text)
    await index.close()`)
  expect(found).toEqual(['환불은 사흘 걸린다.', '환불은 사흘 걸린다.'])
})

test('앱 본체의 묶음에는 PDFium과 HTML 읽기가 들어가지 않는다', async () => {
  expect(readFileSync(join(here, 'main.mjs'), 'utf8')).not.toMatch(/FPDF_LoadMemDocument|charThreshold/)
  // 서버가 쓰는 쪽(intake)을 묶어도 그렇다.
  const { metafile } = await build({
    entryPoints: ['intake', 'index-client'].map((f) => join(server, `src/knowledge/${f}.ts`)),
    outdir: 'out',
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    metafile: true,
  })
  const inputs = Object.keys(metafile.inputs)
  expect(inputs.some((f) => f.endsWith('knowledge/reader-process.ts'))).toBe(true)
  expect(inputs.filter((f) => /pdfium|linkedom|readability|turndown/i.test(f))).toEqual([])
})

test('설치본은 main이 찾는 자리에 묶음과 라이선스를 싣는다(맥 앱에만)', () => {
  const yml = readFileSync(join(desktopDir, 'electron-builder.yml'), 'utf8')
  const mac = yml.slice(yml.indexOf('\nmac:'), yml.indexOf('\nwin:'))
  const entries = [...mac.matchAll(/- from: (\S+)\s+to: (\S+)/g)].map((m) => ({ from: m[1]!, to: m[2]! }))
  const resources = '/Applications/Pitter.app/Contents/Resources'
  const packaged = knowledgeFiles({ packaged: true, resourcesPath: resources, here })
  for (const [name, path] of Object.entries(packaged)) {
    const entry = entries.find((e) => join(resources, e.to) === dirname(path))
    expect(entry, `mac.extraResources에 ${path}로 가는 항목이 없다`).toBeDefined()
    expect(resolve(desktopDir, entry!.from, basename(path))).toBe(built[name as keyof typeof built])
  }
  expect(yml).toContain("'!out/knowledge/**'")
  const notice = readFileSync(join(here, 'knowledge/NOTICE.md'), 'utf8')
  for (const part of ['# @hyzyla/pdfium 3.0.1 (MIT)', 'FreeType', '# linkedom', '# @mozilla/readability', '# turndown'])
    expect(notice).toContain(part)
})
