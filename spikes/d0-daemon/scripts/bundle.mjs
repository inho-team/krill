import { build } from 'esbuild'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export async function bundle(outdir = join(root, 'out')) {
  await build({
    entryPoints: ['gates', 'daemon-main'].map((n) => join(root, `src/${n}.ts`)),
    outdir,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'error',
  })
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await bundle()
