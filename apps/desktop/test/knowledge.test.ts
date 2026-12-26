import { build } from 'esbuild'
import electron from 'electron'
import { execFile } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, onTestFinished, test } from 'vitest'
import { knowledgeFiles } from '../src/knowledge.js'

// Set to the same own folder that main (out/main.mjs) sees.
const here = fileURLToPath(new URL('../out/', import.meta.url))
const desktopDir = fileURLToPath(new URL('..', import.meta.url))
const server = resolve(desktopDir, '../../packages/server')
const built = knowledgeFiles(here)

/** Moves the bundled files to a folder without dependencies and calls them from Electron's main process, as the app does. The code puts its outcome in result. */
async function run(code: string, bytes: Uint8Array = Buffer.alloc(0)): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-knowledge-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  for (const file of Object.values(built)) copyFileSync(file, join(dir, basename(file)))
  writeFileSync(join(dir, 'bytes'), bytes)
  await build({
    stdin: {
      contents: `import { app } from 'electron'
        import { readFileSync } from 'node:fs'
        import { KnowledgeFolder } from './src/knowledge/folder.ts'
        import { KnowledgeIndex } from './src/knowledge/index-client.ts'
        import { SourceReader } from './src/knowledge/reader-process.ts'
        import { utilityReader } from ${JSON.stringify(join(desktopDir, 'src/knowledge-reader.ts'))}
        const dir = ${JSON.stringify(dir)}
        const bytes = readFileSync(dir + '/bytes')
        const reader = (file = '/reader.mjs', ms) => new SourceReader({ file: dir + file, ms, spawn: utilityReader })
        const main = async () => {
          let result
          ${code}
          return result
        }
        app.setPath('userData', dir + '/data')
        app.dock?.hide()
        app.whenReady().then(main).then(
          (result) => process.stdout.write('result=' + JSON.stringify(result) + '\\n', () => app.exit()),
          (e) => process.stderr.write(String(e?.stack), () => app.exit(1)),
        )`,
      resolveDir: server,
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    external: ['electron'],
    outfile: join(dir, 'parent.mjs'),
  })
  const env = { ...process.env, PITTER_TEST_SECRET: 'secret' }
  const { stdout } = await promisify(execFile)(electron as unknown as string, [join(dir, 'parent.mjs')], { env })
  return JSON.parse(/^result=(.*)$/m.exec(stdout)![1]!)
}
const read = ({ bytes, ...job }: { kind: string; bytes: Uint8Array; url?: string }) =>
  run(`result = await reader().read({ ...${JSON.stringify(job)}, bytes })`, bytes)

test('the bundled reader reads a Korean PDF without embedded fonts in Electron, with no dependencies', async () => {
  const bytes = readFileSync(join(server, 'test/knowledge-pdf/korean.pdf'))
  expect(await read({ kind: 'pdf', bytes })).toMatchObject({
    ok: true,
    text: expect.stringContaining('배포 절차와 환불 절차를 적는다.'),
  })
})

test('the bundled reader reads web text and EUC-KR text', async () => {
  const html = '<html><head><title>안내</title></head><body><p>환불은 사흘 걸린다.</p></body></html>'
  expect(await read({ kind: 'web', bytes: Buffer.from(html), url: 'https://example.test/' })).toEqual({
    ok: true,
    title: '안내',
    text: '환불은 사흘 걸린다.',
  })
  expect(await read({ kind: 'text', bytes: Buffer.from([0xc8, 0xaf, 0xba, 0xd2]) })).toEqual({ ok: true, text: '환불' })
})

test('gives the reader no app environment and limits memory; a hang or crash fails only that source', async () => {
  const seen = await run(`
    const { writeFileSync } = await import('node:fs')
    writeFileSync(dir + '/fake.mjs', \`
      import { getHeapStatistics } from 'node:v8'
      process.parentPort.once('message', ({ data }) => {
        if (data.url === 'loop') for (;;);
        if (data.url === 'abort') process.abort()
        const mb = getHeapStatistics().heap_size_limit / 2 ** 20
        process.parentPort.postMessage({ ok: true, text: JSON.stringify([mb < 1200, Object.keys(process.env)]) })
      })\`)
    result = []
    for (const url of ['loop', 'abort', 'env'])
      result.push(await reader('/fake.mjs', 3000).read({ kind: 'text', url, bytes }))`)
  const [loop, abort, env] = seen as [unknown, unknown, { text: string }]
  expect([loop, abort]).toEqual([
    { ok: false, reason: 'timeout' },
    { ok: false, reason: 'broken' },
  ])
  const [limited, names] = JSON.parse(env.text) as [boolean, string[]]
  expect(limited).toBe(true)
  expect(names.filter((n) => /PITTER|ELECTRON|^PATH$|^HOME$/.test(n))).toEqual(['PITTER_READER'])
})

test('the bundled index thread finds two-syllable words in Electron', async () => {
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

test('the app bundle does not include PDFium or the HTML reader', async () => {
  expect(readFileSync(join(here, 'main.mjs'), 'utf8')).not.toMatch(/FPDF_LoadMemDocument|charThreshold/)
  // Also when bundling the part the server uses (intake).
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

test('the installed build has the reader and index in the verified asar, and licenses outside it', () => {
  const yml = readFileSync(join(desktopDir, 'electron-builder.yml'), 'utf8')
  expect(yml).toContain('  files:\n    - out/knowledge/**\n')
  expect(yml).toContain('from: out/knowledge/NOTICE.md')
  for (const fuse of ['runAsNode: false', 'onlyLoadAppFromAsar: true', 'enableEmbeddedAsarIntegrityValidation: true'])
    expect(yml).toContain(`\n  ${fuse}\n`)
  const notice = readFileSync(join(here, 'knowledge/NOTICE.md'), 'utf8')
  for (const part of ['# @hyzyla/pdfium 3.0.1 (MIT)', 'FreeType', '# linkedom', '# @mozilla/readability', '# turndown'])
    expect(notice).toContain(part)
})
