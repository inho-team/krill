// Bundles orca's extension code (MIT, source in packages/orca-client/NOTICE.md) straight from the clone.
// Kept apart from the app bundle because it is read only when extensions are on. src/extensions/orca-shims.ts stands in for the rest of orca.
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('..', import.meta.url))
const pinned = /PINNED_ORCA_COMMIT = '([0-9a-f]{40})'/.exec(
  readFileSync(join(here, '../../packages/orca-client/scripts/bundle.mjs'), 'utf8'),
)?.[1]
const EXT = 'main/browser/extensions/'
/** Modules outside extensions that are used as is. Importing anything not listed here or below stops the bundling. */
const KEPT = [
  'main/browser/backends/offscreen-page-viewport-capture-gate',
  'main/browser/browser-error',
  'main/browser/cookies/sources/',
  'main/browser/guest-lifecycle/browser-page-partition-presence',
  'main/browser/guest-lifecycle/input/browser-guest-input-gesture',
  'main/browser/guest-lifecycle/navigation/browser-guest-unload-policy',
  'main/browser/guest-lifecycle/popups/presentation/native-browser-popup-windows',
  'main/browser/hidden-helper-window',
  'main/browser/sessions/browser-session-frame-preloads',
  'main/browser/sessions/requests/browser-session-request-decisions',
  'main/browser/sessions/requests/browser-session-web-request-observer',
  'main/browser/sessions/requests/browser-session-web-request-owner',
  'main/browser/import/browser-extensions-discovery',
  'main/browser/import/browser-extensions-import',
  'main/filesystem/',
  'main/host/electron-client-request-fetch',
  'main/host/electron-manual-redirect-fetch',
  'main/ipc/renderer-requests/renderer-lifetime-abort',
  'main/lib/unread-response-body',
  'main/network/readable-web-body',
  'main/runtime/events/event-listener-fanout',
]
/** Modules replaced with Pitter's own. */
const SHIMMED = [
  'main/browser/bundled-main-file-path',
  'main/browser/cdp/input/agent-input-injection',
  'main/browser/client-pages/lifecycle/browser-client-page-memory-registry',
  'main/browser/guest-lifecycle/browser-main-window-readiness',
  'main/browser/guest-lifecycle/input/browser-guest-mouse-press',
  'main/browser/guest-lifecycle/input/shortcuts/browser-guest-shortcut-forwarding',
  'main/browser/guest-lifecycle/manager/browser-manager',
  'main/browser/network/egress/browser-route-webrtc-policy',
  'main/browser/routing/local-host-partitions/local-ssh-browser-partitions',
  'main/browser/routing/partitions/browser-route-identity',
  'main/browser/routing/sessions/browser-route-session-runtime',
  'main/browser/sessions/profiles/browser-session-lazy-init-state',
  'main/browser/sessions/profiles/browser-session-local-profile',
  'main/browser/sessions/profiles/browser-session-registry',
  'main/browser/sessions/requests/browser-session-request-gate',
  'main/diagnostics/main-sync-calls',
  'main/i18n/main-i18n',
  'main/ipc/browser/browser-tab-registration-wait',
  'main/network/electron-proxy-credentials',
  'main/network/main-session-fetch',
  'main/notifications/desktop-notification',
  'main/runtime/browser/tabs/browser-tab-renderer-activate',
  'main/runtime/browser/tabs/browser-tab-renderer-close',
  'main/runtime/browser/tabs/browser-tab-renderer-create',
  'main/runtime/window-ownership/window-ownership-reader',
  'main/runtime/window-ownership/workspace-identity-resolution',
  'main/startup/main-process-state',
  'main/telemetry/browser-extensions-banner',
  'main/window/activation/foreground-activation-policy',
  'main/window/app-window-registry',
  'main/window/app-window-routing',
  'main/windows/windows-directory-acl',
  'main/windows/windows-native-registry',
  'main/worker-threads/forked-child-entry-path',
  'shared/execution-host/execution-host',
  'shared/keybindings/definitions',
  'shared/keybindings/matching',
  'shared/orca-profiles/constants',
  'shared/settings/floating-workspace-cohort',
  'shared/window-ownership/window-claims',
]
const PROCESS_HOST = { '@orca/process-host': 'run-process' }

/** Places changed in the original, and how many. If the count differs after upgrading orca, this fails so they are reviewed again. */
const KIND = [/\b(\w+)\.getType\(\)/g, 'kindOf($1)']
const HOST = [/\b(\w+)\.hostWebContents\b/g, 'hostOf($1)']
const PATCHES = {
  'tabs-and-windows/browser-extension-tab-lifecycle': [[...KIND, 1]],
  'tabs-and-windows/browser-extension-tab-model': [
    [...KIND, 1],
    [...HOST, 1],
  ],
  'web-store/browser-extension-webstore-bridge-host': [[...KIND, 1]],
  'web-store/browser-extension-webstore-events': [[...KIND, 1]],
  'profile-sessions/browser-extension-idle-tracking': [[...KIND, 1]],
  'profile-sessions/browser-extension-route-sessions': [[...KIND, 1]],
  'side-panel/browser-extension-side-panel-attach': [[...HOST, 1]],
  'side-panel/browser-extension-side-panel-guests': [
    [...KIND, 2],
    [...HOST, 1],
  ],
  'actions/browser-extension-popup-dismissal': [[...HOST, 1]],
  'api/downloads-save-as': [[...HOST, 1]],
  'native-messaging/browser-extension-native-ports': [[...HOST, 2]],
  'profile-storage/browser-extension-retired-profile-storage': [[/persist:orca-/g, 'persist:pitter-', 1]],
}

const posix = (p) => p.split(sep).join('/')

export async function bundleExtensions(out) {
  const clone = realpathSync(join(here, '../../docs/references/orca'))
  const commit = execFileSync('git', ['-C', clone, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  if (commit !== pinned)
    throw new Error(`The orca clone is at commit ${commit}. It must be the pinned commit ${pinned}.`)
  const src = join(clone, 'src')
  const shims = join(here, 'src/extensions/orca-shims.ts')
  const patched = new Set()
  const unknown = new Set()
  /** Name under orca's src, without the extension. */
  const nameOf = (path) => posix(relative(src, path)).replace(/\.ts$/, '')
  const orca = {
    name: 'orca',
    setup(b) {
      b.onResolve({ filter: /^orca\// }, (a) => ({ path: join(src, `${a.path.slice(5)}.ts`) }))
      b.onResolve({ filter: /^@orca\// }, (a) => {
        const file = PROCESS_HOST[a.path] ?? /^@orca\/process-host\/([\w-]+)$/.exec(a.path)?.[1]
        return file
          ? { path: join(src, 'packages/process-host/src', `${file}.ts`) }
          : { errors: [{ text: `Unknown package: ${a.path}` }] }
      })
      // Packages are not installed in the clone. Pitter's are used.
      b.onResolve({ filter: /^(zod|tldts|fflate)$/ }, (a) =>
        a.importer.startsWith(src) ? b.resolve(a.path, { kind: a.kind, resolveDir: here }) : undefined,
      )
      b.onResolve({ filter: /^\./ }, (a) => {
        if (!a.importer.startsWith(src)) return undefined
        const name = nameOf(resolve(dirname(a.importer), a.path))
        if (SHIMMED.includes(name)) return { path: shims }
        if (!name.startsWith('main/') || name.startsWith(EXT)) return undefined
        if (!KEPT.some((k) => (k.endsWith('/') ? name.startsWith(k) : name === k)))
          unknown.add(`${name} ← ${nameOf(a.importer)}`)
        return undefined
      })
      b.onLoad({ filter: /\.ts$/ }, (a) => {
        if (!a.path.startsWith(src)) return undefined
        const name = nameOf(a.path)
        const edits = name.startsWith(EXT) && PATCHES[name.slice(EXT.length)]
        if (!edits) return undefined
        let contents = readFileSync(a.path, 'utf8')
        for (const [from, to, count] of edits) {
          const found = contents.match(from)?.length ?? 0
          if (found !== count)
            return { errors: [{ text: `${name}: ${from} appeared ${found} times. Expected ${count}.` }] }
          contents = contents.replace(from, to)
        }
        patched.add(name.slice(EXT.length))
        const helpers = ['kindOf', 'hostOf'].filter((f) => contents.includes(`${f}(`))
        const add = helpers.length ? `import { ${helpers.join(', ')} } from ${JSON.stringify(shims)}\n` : ''
        return { contents: add + contents, loader: 'ts' }
      })
    },
  }
  const common = { bundle: true, logLevel: 'warning', external: ['electron'], plugins: [orca], legalComments: 'inline' }
  const made = await build({
    ...common,
    entryPoints: [join(here, 'src/extensions/orca-entry.ts')],
    outfile: join(out, 'extensions.mjs'),
    platform: 'node',
    format: 'esm',
    target: 'node22',
    metafile: true,
    banner: {
      js: "import { createRequire as __pitterRequire } from 'node:module'; const require = __pitterRequire(import.meta.url);",
    },
  })
  if (unknown.size)
    throw new Error(`The extension bundle imports unknown orca modules:\n${[...unknown].sort().join('\n')}`)
  const missed = Object.keys(PATCHES).filter((k) => !patched.has(k))
  if (missed.length) throw new Error(`orca files to change are not in the bundle: ${missed.join(', ')}`)
  const script = (entry, name, format) =>
    build({
      ...common,
      entryPoints: [join(src, 'preload', `${entry}.ts`)],
      outfile: join(out, name),
      platform: 'browser',
      format,
      target: 'es2022',
      charset: 'ascii',
    })
  // The names are exactly what orca's code looks for.
  await script('browser-extension-preload', 'browser-extension-preload.js', 'cjs')
  await script('browser-extension-worker-shim', 'orca-extension-api.js', 'iife')
  await script('browser-extension-content-script-api', 'orca-content-script-api.js', 'iife')
  return made.metafile
}
