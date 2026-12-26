import { dirname, join, resolve } from 'node:path'
import { runLauncher } from './launcher.js'

// Called by the scheduled task: launcher.mjs <install folder> [arguments passed to the daemon]
const root = resolve(process.argv[2]!)
await runLauncher({ root, dataDir: join(dirname(root), 'daemon-data'), args: process.argv.slice(3) })
