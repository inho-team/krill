// Some orca sources use CommonJS globals (__dirname, __filename, require) at the top level of a module.
export const ESM_CJS_BANNER = [
  "import { createRequire as __krillCreateRequire } from 'node:module';",
  "import { fileURLToPath as __krillFileURLToPath } from 'node:url';",
  "import { dirname as __krillDirname } from 'node:path';",
  'const require = __krillCreateRequire(import.meta.url);',
  'const __filename = __krillFileURLToPath(import.meta.url);',
  'const __dirname = __krillDirname(__filename);'
].join('\n')
