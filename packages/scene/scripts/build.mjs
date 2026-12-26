// Bundles the scene kit into one file. The 3D tab runs in a frame without network access, so it cannot load parts separately.
import { cpSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))

/** Creates kit.js and places/ in out. */
export async function buildKit(out = join(root, 'out')) {
  rmSync(out, { recursive: true, force: true })
  await build({
    entryPoints: [join(root, 'src/kit.ts')],
    outfile: join(out, 'kit.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'inline',
    logLevel: 'warning',
  })
  cpSync(join(root, 'places'), join(out, 'places'), { recursive: true })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await buildKit()
