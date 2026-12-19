// orca 소스 일부가 CommonJS 전역(__dirname, __filename, require)을 모듈 최상단에서 쓴다.
export const ESM_CJS_BANNER = [
  "import { createRequire as __krillCreateRequire } from 'node:module';",
  "import { fileURLToPath as __krillFileURLToPath } from 'node:url';",
  "import { dirname as __krillDirname } from 'node:path';",
  'const require = __krillCreateRequire(import.meta.url);',
  'const __filename = __krillFileURLToPath(import.meta.url);',
  'const __dirname = __krillDirname(__filename);',
].join('\n')
