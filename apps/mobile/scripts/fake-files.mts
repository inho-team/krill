// The files the test server shows. Creates files of each format in a temporary folder and reads them like a real disk.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readSync,
  closeSync,
  statSync,
  writeFileSync,
  readFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { FoundText } from '@pitter/protocol'
import type { OrcaFiles } from '@pitter/orca-client'

const quiet = { stdio: 'ignore' } as const

/** Creates text, code, a large log, images, a PDF, a video and unknown formats. Files that need a missing tool are skipped. */
function makeSamples(): string {
  const root = mkdtempSync(join(tmpdir(), 'pitter-files-'))
  const put = (path: string, content: string | Uint8Array) => {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  put(
    'README.md',
    '# Test repository\n\nFor opening **files** on the phone.\n\n- Text and code\n- Images, PDF, video\n\n```sh\npnpm check\n```\n',
  )
  put(
    'src/app.ts',
    [
      "import { readFile } from 'node:fs/promises'",
      '',
      '/** Reads the settings. Uses the defaults if there are none. */',
      'export async function loadConfig(path: string): Promise<Config> {',
      '  const text = await readFile(path, "utf8").catch(() => undefined)',
      '  if (text === undefined) return { port: 47843, name: `pitter-${Date.now()}` }',
      '  return JSON.parse(text) as Config',
      '}',
      '',
      '/*',
      ' * A comment over several lines',
      ' * keeps its color too.',
      ' */',
      `const veryLongLine = [${Array.from({ length: 60 }, (_, i) => `"value ${i}"`).join(', ')}]`,
      '\texport const tabbed = true',
      ...Array.from({ length: 400 }, (_, i) => `export const n${i} = ${i} // line ${i}`),
    ].join('\n') + '\n',
  )
  put('src/한글 이름.py', 'def 인사(이름):\n    """문서 문자열"""\n    return f"안녕, {이름}"\n')
  put('src/empty.txt', '')
  put(
    'logs/big.log',
    Array.from({ length: 60_000 }, (_, i) => `${i + 1} 한글과 abc 줄을 길게 찍는다 ${'='.repeat(i % 40)}`).join('\n') +
      '\n',
  )
  put(
    'data/unknown.bin',
    Uint8Array.from({ length: 4096 }, (_, i) => i % 256),
  )
  for (let i = 0; i < 300; i++) put(`many/file-${i}.txt`, `${i}\n`)
  mkdirSync(join(root, 'media'), { recursive: true })
  try {
    execFileSync(
      'ffmpeg',
      ['-f', 'lavfi', '-i', 'testsrc=size=1600x900:rate=1', '-frames:v', '1', join(root, 'media/shot.png')],
      quiet,
    )
    execFileSync(
      'ffmpeg',
      [
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=640x360:rate=30',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440',
        '-t',
        '8',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        join(root, 'media/clip.mp4'),
      ],
      quiet,
    )
  } catch {
    console.log('ffmpeg is missing, so no images or video were created.')
  }
  try {
    put('media/pages.txt', Array.from({ length: 200 }, (_, i) => `PDF line ${i + 1}`).join('\n'))
    put(
      'media/doc.pdf',
      execFileSync('cupsfilter', [join(root, 'media/pages.txt')], { stdio: ['ignore', 'pipe', 'ignore'] }),
    )
  } catch {
    console.log('cupsfilter is missing, so no PDF was created.')
  }
  return root
}

/** Connects the fake orca's file reads to the temporary folder. */
export function sampleFiles(): Pick<OrcaFiles, 'list' | 'chunk' | 'find' | 'search' | 'read' | 'write'> & {
  root: string
} {
  const root = makeSamples()
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(join(dir, e.name)) : [relative(root, join(dir, e.name))],
    )
  const versionOf = (content: Uint8Array | string) => createHash('sha1').update(content).digest('hex')
  const diskOf = (path: string) => {
    try {
      return readFileSync(join(root, path))
    } catch {
      return undefined
    }
  }
  return {
    root,
    read: async (_c, _wt, path) => {
      const bytes = readFileSync(join(root, path))
      if (bytes.includes(0)) return { path, content: '', truncated: false, size: 0, binary: true }
      return { path, content: bytes.toString('utf8'), truncated: false, size: bytes.length, version: versionOf(bytes) }
    },
    // Write only when the version from opening matches the disk.
    write: async (_c, _wt, a) => {
      const disk = diskOf(a.path)
      if (!disk && !a.recreate) return { state: 'conflict', reason: 'missing' }
      if (disk && versionOf(disk) !== a.version) return { state: 'conflict', reason: 'changed' }
      mkdirSync(join(root, a.path, '..'), { recursive: true })
      writeFileSync(join(root, a.path), a.content)
      return { state: 'saved', version: versionOf(a.content) }
    },
    list: async (_c, _wt, path) =>
      readdirSync(join(root, path), { withFileTypes: true }).map((e) => ({
        name: e.name,
        dir: e.isDirectory(),
        link: e.isSymbolicLink(),
      })),
    chunk: async (_c, _wt, a) => {
      const file = join(root, a.path)
      const stat = statSync(file, { throwIfNoEntry: false })
      if (!stat?.isFile()) return undefined
      const bytes = Buffer.alloc(Math.max(0, Math.min(a.length, stat.size - a.offset)))
      const fd = openSync(file, 'r')
      readSync(fd, bytes, 0, bytes.length, a.offset)
      closeSync(fd)
      return { bytes, size: stat.size }
    },
    find: async (_c, _wt, query) => {
      const hit = walk(root).filter((p) => p.toLowerCase().includes(query.toLowerCase()))
      return { files: hit.slice(0, 32).map((path) => ({ path, binary: false })), truncated: hit.length > 32 }
    },
    search: async (_c, _wt, a): Promise<FoundText> => {
      const files: FoundText['files'] = []
      let total = 0
      for (const path of walk(root)) {
        if (/\.(png|mp4|pdf|bin)$/.test(path)) continue
        const matches = readFileSync(join(root, path), 'utf8')
          .split('\n')
          .flatMap((text, i) => {
            const at = text.toLowerCase().indexOf(a.query.toLowerCase())
            if (at < 0) return []
            const [before, match, after] = [
              text.slice(0, at),
              text.slice(at, at + a.query.length),
              text.slice(at + a.query.length),
            ]
            return [{ line: i + 1, before: before.slice(-60), match, after: after.slice(0, 120) }]
          })
        total += matches.length
        if (matches.length && total <= 500) files.push({ path, matches })
      }
      return { files, total, truncated: total > 500 }
    },
  }
}
