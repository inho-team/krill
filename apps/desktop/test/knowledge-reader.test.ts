import { build } from 'esbuild'
import electron from 'electron'
import { execFile } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, onTestFinished, test } from 'vitest'
import { knowledgeReaderPath } from '../src/knowledge.js'

// main(out/main.mjs)이 보는 자기 폴더와 같게 잡는다.
const here = fileURLToPath(new URL('../out/', import.meta.url))
const desktopDir = fileURLToPath(new URL('..', import.meta.url))
const server = resolve(desktopDir, '../../packages/server')
const built = knowledgeReaderPath({ packaged: false, resourcesPath: '/nowhere', here })

/** 묶은 파일을 의존성이 없는 폴더로 옮긴다. 앱과 같이 Electron이 서버의 SourceReader로 띄운다. */
async function read(job: { kind: string; bytes: Uint8Array; url?: string }): Promise<unknown> {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-reader-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  copyFileSync(built, join(dir, 'reader.mjs'))
  writeFileSync(join(dir, 'bytes'), job.bytes)
  await build({
    stdin: {
      contents: `import { readFileSync } from 'node:fs'
        import { SourceReader } from './src/knowledge/reader-process.ts'
        const job = { ...${JSON.stringify({ ...job, bytes: undefined })}, bytes: readFileSync('bytes') }
        console.log(JSON.stringify(await new SourceReader({ file: ${JSON.stringify(join(dir, 'reader.mjs'))} }).read(job)))`,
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

test('앱 본체의 묶음에는 PDFium과 HTML 읽기가 들어가지 않는다', async () => {
  expect(readFileSync(join(here, 'main.mjs'), 'utf8')).not.toMatch(/FPDF_LoadMemDocument|charThreshold/)
  // 서버가 쓰는 쪽(intake)을 묶어도 그렇다.
  const { metafile } = await build({
    entryPoints: [join(server, 'src/knowledge/intake.ts')],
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

test('설치본은 main이 찾는 자리에 읽기 파일과 라이선스를 싣는다(맥 앱에만)', () => {
  const yml = readFileSync(join(desktopDir, 'electron-builder.yml'), 'utf8')
  const mac = yml.slice(yml.indexOf('\nmac:'), yml.indexOf('\nwin:'))
  const entries = [...mac.matchAll(/- from: (\S+)\s+to: (\S+)/g)].map((m) => ({ from: m[1]!, to: m[2]! }))
  const resources = '/Applications/Pitter.app/Contents/Resources'
  const packaged = knowledgeReaderPath({ packaged: true, resourcesPath: resources, here })
  const entry = entries.find((e) => join(resources, e.to, 'reader.mjs') === packaged)
  expect(entry, `mac.extraResources에 ${packaged}로 가는 항목이 없다`).toBeDefined()
  expect(resolve(desktopDir, entry!.from, 'reader.mjs')).toBe(built)
  expect(yml).toContain("'!out/knowledge/**'")
  const notice = readFileSync(join(here, 'knowledge/NOTICE.md'), 'utf8')
  for (const part of ['# @hyzyla/pdfium 3.0.1 (MIT)', 'FreeType', '# linkedom', '# @mozilla/readability', '# turndown'])
    expect(notice).toContain(part)
})
