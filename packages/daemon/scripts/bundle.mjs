// 데몬과 launcher를 파일 하나씩(out/app/*.mjs)으로 묶는다. Node만 있으면 돈다.
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const bundle = (outdir, entryPoints, first = '', more = {}) =>
  build({
    absWorkingDir: root,
    entryPoints,
    outdir,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    // ws는 CommonJS라 require를 쓴다.
    banner: {
      js: `${first}import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);`,
    },
    external: ['bufferutil', 'utf-8-validate'],
    logLevel: 'error',
    ...more,
  })

/** 묶음에 든 Pitter 소스를 마지막으로 바꾼 커밋의 시각(초). git으로 알 수 없으면 undefined. */
function lastChange({ inputs }) {
  const files = Object.keys(inputs).filter((path) => !path.includes('node_modules/'))
  try {
    const time = execFileSync('git', ['log', '-1', '--format=%ct', '--', ...files], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return Number(time.trim()) || undefined
  } catch {
    return undefined
  }
}

/**
 * 같은 커밋은 어디서 묶어도 같은 파일이 된다. 버전을 파일 해시로 구분하기 때문이다.
 * 데몬은 첫 줄에 버전의 앞뒤를 가릴 번호를 적는다(protocol.ts의 buildOf가 읽는다).
 */
export async function bundleApp(outdir = join(root, 'out/app')) {
  const daemon = { daemon: join(root, 'src/cli.ts') }
  const { metafile } = await bundle(outdir, daemon, '', { metafile: true, write: false })
  const build = lastChange(metafile)
  await Promise.all([
    bundle(outdir, daemon, build ? `// krill-daemon build=${build}\n` : ''),
    bundle(outdir, { launcher: join(root, 'src/install/launcher-cli.ts') }),
  ])
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await bundleApp()
