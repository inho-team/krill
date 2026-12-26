// Bundles the in-app computer screen page and device screen page into one file each. The results (page.generated.ts) are committed.
// Run: pnpm --filter @pitter/mobile build:screen
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url).href)
export const OUT = here('../src/screen/page.generated.ts')
export const DEVICE_OUT = here('../src/device/page.generated.ts')

async function page(entry: string): Promise<string> {
  const r = await build({
    entryPoints: [here(entry)],
    bundle: true,
    minify: true,
    write: false,
    target: ['safari16.4', 'chrome110'],
    legalComments: 'none',
    // The page only needs to read frame headers. Bundling everything would pull in zod too.
    alias: { '@pitter/protocol': here('../../../packages/protocol/src/device-frame.ts') },
  })
  // Keep a closing tag inside the script from cutting the page short.
  const script = r.outputFiles[0]!.text.replaceAll('</script', '<\\/script')
  const html = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src blob:">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>html,body{margin:0;height:100%;overflow:hidden;overscroll-behavior:none;background:#000;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
#stage{width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;touch-action:none}
#screen{display:block;flex:none;background:#000;transform-origin:center}
#point{display:none;position:absolute;width:18px;height:18px;margin:-11px 0 0 -11px;border-radius:50%;border:2px solid #b98ae0;box-shadow:0 0 0 1px rgba(0,0,0,.5);pointer-events:none}</style></head>
<body><div id="stage"><canvas id="screen"></canvas></div><script>${script}</script></body></html>`
  return [
    '// scripts/build-screen.mts가 만든다. 손으로 고치지 않는다.',
    `export const PAGE = ${JSON.stringify(html)}`,
    '',
  ].join('\n')
}

/** The computer screen page. */
export const screenPage = () => page('../src/screen/page.ts')
/** The simulator and emulator screen page. */
export const devicePage = () => page('../src/device/page.ts')

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(OUT, await screenPage())
  writeFileSync(DEVICE_OUT, await devicePage())
}
