// Bundles src/orca.ts into out/orca.mjs and reports the number of files pulled in from the clone and the external packages.
import { build } from 'esbuild'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ESM_CJS_BANNER } from './esm-banner.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const external = new Set()
const unresolved = []

const recordExternals = {
  name: 'record-externals',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.path.startsWith('node:')) return { path: args.path, external: true }
      const name = args.path.startsWith('@')
        ? args.path.split('/').slice(0, 2).join('/')
        : args.path.split('/')[0]
      external.add(name)
      return { path: args.path, external: true }
    })
  }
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
    plugins: [recordExternals]
  })
} catch (error) {
  for (const e of error.errors ?? []) unresolved.push(`${e.location?.file ?? '?'}: ${e.text}`)
}

const inputs = result ? Object.keys(result.metafile.inputs) : []
const report = {
  inputsFromClone: inputs.filter((p) => p.includes('docs/references/orca/')).length,
  externalPackages: [...external].sort(),
  unresolved
}
writeFileSync(`${root}out/bundle-report.json`, `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify(report))
