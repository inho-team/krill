// 장면 키트를 한 파일로 묶는다. 3D 탭은 네트워크가 막힌 틀에서 돌아 나눠 받을 수 없다.
import { cpSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))

/** out에 kit.js와 places/를 만든다. */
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
