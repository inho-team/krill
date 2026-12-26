// Builds the client and browser bundles from the pinned Orca source.
import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESM_CJS_BANNER } from './esm-banner.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

// Does not bundle if the clone is not at the pinned commit (NOTICE.md).
export const PINNED_ORCA_COMMIT = '2bff2a6317e7cfbd7edc011fe96d4649975b696e'
const cloneDir = fileURLToPath(new URL('../../../docs/references/orca', import.meta.url))
let cloneCommit = ''
try {
  cloneCommit = execFileSync('git', ['-C', cloneDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
} catch {
  console.error(`No orca clone: docs/references/orca (follow the clone setup in NOTICE.md)`)
  process.exit(1)
}
if (cloneCommit !== PINNED_ORCA_COMMIT) {
  console.error(`The orca clone is at commit ${cloneCommit}. It must be at the pinned commit ${PINNED_ORCA_COMMIT}.`)
  process.exit(1)
}
const external = new Set()
const unresolved = []

const recordExternals = {
  name: 'record-externals',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (args) => {
      // Windows absolute paths (D:\…) and entry points are not package names.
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

// The plugin catalog's schema uses only the zod installed for the client.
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
    if (output.imports.some((i) => i.path !== 'zod')) throw Error('Check the external dependencies of the catalog.')
  }
  const file = root + 'out/plugin-catalog.mjs'
  const content = preview.outputFiles[0].contents
  if (!existsSync(file) || !readFileSync(file).equals(content)) writeFileSync(file, content)
} catch (error) {
  if (!error.errors?.length) throw error
  for (const e of error.errors) unresolved.push(e.text)
}

// The other browser bundles do not allow external dependencies.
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
              : { errors: [{ text: `The browser bundle pulls in ${args.path}` }] },
          )
        },
      },
    ],
  })
  // Keeps an open Vite screen from resetting when unit tests rebuild the same bundle.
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
// If something could not be bundled, exit with failure (so that the next step does not continue with an empty bundle).
if (!result || unresolved.length > 0) process.exit(1)
