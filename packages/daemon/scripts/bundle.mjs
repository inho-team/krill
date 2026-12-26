// Bundles the daemon and the launcher into one file each (out/app/*.mjs). They run with just Node.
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
    // ws is CommonJS, so it uses require.
    banner: {
      js: `${first}import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);`,
    },
    external: ['bufferutil', 'utf-8-validate'],
    logLevel: 'error',
    ...more,
  })

/** Time (seconds) of the last commit that changed the Pitter sources in the bundle. undefined if git cannot tell. */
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
 * The same commit gives the same file wherever it is bundled, because versions are told apart by file hash.
 * The daemon has a number on its first line that tells which version is newer (read by buildOf in protocol.ts).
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
