// 스킨의 CSS 변수를 src/theme/skins.css로 쓴다. 실행: pnpm --filter @pitter/web build:skins
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { skinsCss } from '../src/theme/skin-tokens.js'

writeFileSync(join(import.meta.dirname, '..', 'src', 'theme', 'skins.css'), skinsCss())
