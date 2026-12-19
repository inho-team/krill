// 데몬을 파일 하나(out/app/daemon.mjs)로 묶는다. Node만 있으면 돈다.
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const bundleApp = () =>
  build({
    entryPoints: [join(root, 'src/cli.ts')],
    outfile: join(root, 'out/app/daemon.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    // ws는 CommonJS라 require를 쓴다.
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    external: ['bufferutil', 'utf-8-validate'],
    logLevel: 'error',
  })

if (process.argv[1] === fileURLToPath(import.meta.url)) await bundleApp()
