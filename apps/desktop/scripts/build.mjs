// main(ESM)과 preload(CJS, sandbox 요구)를 esbuild로 묶는다. 서버·orca 연결기까지 한 파일에 넣는다.
import { build } from 'esbuild'

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  external: ['electron'],
  logLevel: 'warning',
}
await build({
  ...common,
  entryPoints: ['src/main.ts'],
  outfile: 'out/main.mjs',
  format: 'esm',
  // 묶은 CJS 의존성(ws 등)이 require를 쓰므로 ESM 안에 require를 만들어 둔다.
  banner: {
    js: "import { createRequire as __krillDesktopRequire } from 'node:module'; const require = __krillDesktopRequire(import.meta.url);",
  },
})
await build({ ...common, entryPoints: ['src/preload.ts'], outfile: 'out/preload.cjs', format: 'cjs' })
