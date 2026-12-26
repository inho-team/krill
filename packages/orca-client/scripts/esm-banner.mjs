// Some orca sources use CommonJS globals (__dirname, __filename, require) at the top level of a module.
export const ESM_CJS_BANNER = [
  "import { createRequire as __pitterCreateRequire } from 'node:module';",
  "import { fileURLToPath as __pitterFileURLToPath } from 'node:url';",
  "import { dirname as __pitterDirname } from 'node:path';",
  'const require = __pitterCreateRequire(import.meta.url);',
  'const __filename = __pitterFileURLToPath(import.meta.url);',
  'const __dirname = __pitterDirname(__filename);',
].join('\n')
