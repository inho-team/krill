// 고정한 Orca 소스에서 클라이언트와 브라우저용 묶음을 만든다.
import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESM_CJS_BANNER } from './esm-banner.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

// 클론이 고정 커밋이 아니면 묶지 않는다(NOTICE.md).
export const PINNED_ORCA_COMMIT = '2bff2a6317e7cfbd7edc011fe96d4649975b696e'
const cloneDir = fileURLToPath(new URL('../../../docs/references/orca', import.meta.url))
let cloneCommit = ''
try {
  cloneCommit = execFileSync('git', ['-C', cloneDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
} catch {
  console.error(`orca 클론이 없다: docs/references/orca (NOTICE.md의 클론 준비를 따른다)`)
  process.exit(1)
}
if (cloneCommit !== PINNED_ORCA_COMMIT) {
  console.error(`orca 클론 커밋이 ${cloneCommit}다. 고정 커밋 ${PINNED_ORCA_COMMIT}이어야 한다.`)
  process.exit(1)
}
const external = new Set()
const unresolved = []

const recordExternals = {
  name: 'record-externals',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (args) => {
      // Windows 절대 경로(D:\…)와 진입점은 패키지 이름이 아니다.
      if (args.kind === 'entry-point' || isAbsolute(args.path)) return undefined
      if (args.path.startsWith('node:')) return { path: args.path, external: true }
      const name = args.path.startsWith('@') ? args.path.split('/').slice(0, 2).join('/') : args.path.split('/')[0]
      external.add(name)
      return { path: args.path, external: true }
    })
  },
}

mkdirSync(`${root}out`, { recursive: true })
let result
try {
  result = await build({
    entryPoints: [`${root}src/orca.ts`],
    outfile: `${root}out/orca.mjs`,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    metafile: true,
    banner: { js: ESM_CJS_BANNER },
    logLevel: 'silent',
    plugins: [recordExternals],
  })
} catch (error) {
  for (const e of error.errors ?? []) unresolved.push(`${e.location?.file ?? '?'}: ${e.text}`)
}

// 플러그인 카탈로그의 스키마는 클라이언트에 설치된 zod만 사용한다.
try {
  const preview = await build({
    entryPoints: [root + 'src/plugin-catalog.orca.ts'],
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    write: false,
    metafile: true,
    packages: 'external',
    logLevel: 'silent',
  })
  for (const output of Object.values(preview.metafile.outputs)) {
    if (output.imports.some((i) => i.path !== 'zod')) throw Error('카탈로그의 외부 의존성을 확인하세요.')
  }
  const file = root + 'out/plugin-catalog.mjs'
  const content = preview.outputFiles[0].contents
  if (!existsSync(file) || !readFileSync(file).equals(content)) writeFileSync(file, content)
} catch (error) {
  if (!error.errors?.length) throw error
  for (const e of error.errors) unresolved.push(e.text)
}

// 다른 브라우저 묶음은 외부 의존성을 허용하지 않는다.
try {
  const browser = await build({
    write: false,
    entryPoints: ['visual-frame', 'mcp-catalog', 'dictation', 'agent-names'].map((name) => ({
      in: `${root}src/${name}.orca.ts`,
      out: name,
    })),
    outdir: `${root}out`,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    logLevel: 'silent',
    plugins: [
      {
        name: 'no-externals',
        setup(b) {
          b.onResolve({ filter: /^[^./]/ }, (args) =>
            args.kind === 'entry-point' || isAbsolute(args.path)
              ? undefined
              : { errors: [{ text: `브라우저 묶음이 ${args.path}를 끌어온다` }] },
          )
        },
      },
    ],
  })
  // 단위 시험이 같은 묶음을 다시 만들어도 열린 Vite 화면을 초기화하지 않는다.
  for (const file of browser.outputFiles) {
    if (existsSync(file.path) && readFileSync(file.path).equals(file.contents)) continue
    writeFileSync(file.path, file.contents)
  }
} catch (error) {
  if (!error.errors?.length) throw error
  for (const e of error.errors ?? []) unresolved.push(`${e.location?.file ?? '?'}: ${e.text}`)
}

const inputs = result ? Object.keys(result.metafile.inputs) : []
const report = {
  inputsFromClone: inputs.filter((p) => p.includes('docs/references/orca/')).length,
  externalPackages: [...external].sort(),
  unresolved,
}
writeFileSync(`${root}out/bundle-report.json`, `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify(report))
// 묶지 못한 것이 있으면 실패로 끝낸다(빈 묶음으로 다음 단계가 이어지지 않게).
if (!result || unresolved.length > 0) process.exit(1)
