import { dirname, join, resolve } from 'node:path'
import { runLauncher } from './launcher.js'

// 예약 작업이 부른다: launcher.mjs <설치 폴더> [데몬에 넘길 인자]
const root = resolve(process.argv[2]!)
await runLauncher({ root, dataDir: join(dirname(root), 'daemon-data'), args: process.argv.slice(3) })
