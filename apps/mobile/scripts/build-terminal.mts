// 앱 안의 터미널 페이지를 한 파일로 묶는다. 결과(src/terminal/page.generated.ts)는 커밋한다.
// 실행: pnpm --filter @pitter/mobile build:terminal
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url).href)
export const OUT = here('../src/terminal/page.generated.ts')

export async function terminalPage(): Promise<string> {
  const r = await build({
    entryPoints: [here('../src/terminal/page.ts')],
    bundle: true,
    minify: true,
    write: false,
    target: ['safari16.4', 'chrome110'],
    legalComments: 'none',
    // 웹 앱의 코드도 이 앱의 xterm과 같은 것을 쓴다.
    alias: { '@xterm/xterm': require.resolve('@xterm/xterm') },
  })
  // 스크립트 안의 닫는 태그가 페이지를 끊지 않게 한다.
  const script = r.outputFiles[0]!.text.replaceAll('</script', '<\\/script')
  const css = readFileSync(require.resolve('@xterm/xterm/css/xterm.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const fonts = [400, 500].map((w) => {
    const file = require.resolve(`@fontsource/jetbrains-mono/files/jetbrains-mono-latin-${w}-normal.woff2`)
    const data = readFileSync(file).toString('base64')
    return `@font-face{font-family:"JetBrains Mono";font-weight:${w};src:url(data:font/woff2;base64,${data})}`
  })
  const html = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>${fonts.join('')}${css.replace(/\s+/g, ' ')}
html,body{margin:0;height:100%;overflow:hidden;overscroll-behavior:none;-webkit-text-size-adjust:none;-webkit-touch-callout:none}
body{box-sizing:border-box;padding:8px 8px 4px 20px}
#terminal{width:100%;height:100%;overflow:hidden}
.xterm{font-variant-ligatures:none}</style></head>
<body><div id="terminal"></div><script>window.pitterLook=__LOOK__</script><script>${script}</script></body></html>`
  return [
    '// scripts/build-terminal.mts가 만든다. 손으로 고치지 않는다.',
    '// xterm.js: MIT, The xterm.js authors. JetBrains Mono: SIL Open Font License 1.1, The JetBrains Mono Project Authors.',
    `export const PAGE = ${JSON.stringify(html)}`,
    '',
  ].join('\n')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(OUT, await terminalPage())
