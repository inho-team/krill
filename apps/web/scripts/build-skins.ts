// Writes the CSS variables of the skins to src/theme/skins.css. Run: pnpm --filter @pitter/web build:skins
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { skinsCss } from '../src/theme/skin-tokens.js'

writeFileSync(join(import.meta.dirname, '..', 'src', 'theme', 'skins.css'), skinsCss())
