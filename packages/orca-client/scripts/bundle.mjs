// src/orca.ts를 묶어 out/orca.mjs를, src/visual-frame.orca.ts를 묶어 out/visual-frame.mjs를 만들고, 클론에서 끌려온 파일 수와 외부 패키지를 보고한다.
import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'
import { mkdirSync, writeFileSync } from 'node:fs'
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

// 채팅 그림 틀은 브라우저에서 돈다. 밖에서 가져오는 것이 하나라도 있으면 실패로 본다.
try {
  await build({
    entryPoints: [`${root}src/visual-frame.orca.ts`],
    outfile: `${root}out/visual-frame.mjs`,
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
} catch (error) {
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
