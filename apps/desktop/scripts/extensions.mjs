// orca의 확장 프로그램 코드(MIT, 출처는 packages/orca-client/NOTICE.md)를 클론에서 바로 묶는다.
// 확장을 켠 때만 읽으므로 앱의 묶음과 나눈다. orca의 다른 부분은 src/extensions/orca-shims.ts가 대신한다.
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
/** 원본을 그대로 쓰는 확장 밖의 모듈. 여기에도 아래에도 없는 것을 부르면 묶지 않는다. */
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
/** Pitter의 것으로 바꾸는 모듈. */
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

/** 원본에서 고치는 곳과 그 수. orca를 올려 수가 달라지면 실패해 다시 보게 한다. */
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
  if (commit !== pinned) throw new Error(`orca 클론 커밋이 ${commit}다. 고정 커밋 ${pinned}이어야 한다.`)
  const src = join(clone, 'src')
  const shims = join(here, 'src/extensions/orca-shims.ts')
  const patched = new Set()
  const unknown = new Set()
  /** orca의 src 아래에서의 이름. 확장자는 뺀다. */
  const nameOf = (path) => posix(relative(src, path)).replace(/\.ts$/, '')
  const orca = {
    name: 'orca',
    setup(b) {
      b.onResolve({ filter: /^orca\// }, (a) => ({ path: join(src, `${a.path.slice(5)}.ts`) }))
      b.onResolve({ filter: /^@orca\// }, (a) => {
        const file = PROCESS_HOST[a.path] ?? /^@orca\/process-host\/([\w-]+)$/.exec(a.path)?.[1]
        return file
          ? { path: join(src, 'packages/process-host/src', `${file}.ts`) }
          : { errors: [{ text: `모르는 꾸러미다: ${a.path}` }] }
      })
      // 클론에는 꾸러미를 깔지 않는다. Pitter에 있는 것을 쓴다.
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
            return { errors: [{ text: `${name}: ${from}가 ${found}번 나왔다. ${count}번이어야 한다.` }] }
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
  if (unknown.size) throw new Error(`확장 묶음이 모르는 orca 모듈을 부른다:\n${[...unknown].sort().join('\n')}`)
  const missed = Object.keys(PATCHES).filter((k) => !patched.has(k))
  if (missed.length) throw new Error(`고칠 orca 파일이 묶음에 없다: ${missed.join(', ')}`)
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
  // 이름은 orca의 코드가 찾는 그대로다.
  await script('browser-extension-preload', 'browser-extension-preload.js', 'cjs')
  await script('browser-extension-worker-shim', 'orca-extension-api.js', 'iife')
  await script('browser-extension-content-script-api', 'orca-content-script-api.js', 'iife')
  return made.metafile
}
