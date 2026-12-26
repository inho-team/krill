import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CliBundle } from '@pitter/protocol'

export type InstallFiles = {
  bundle: CliBundle
  /** Install scripts before the address is filled in. */
  sh: string
  ps1: string
}

/** Skills for commands that work only on the computer with the app. Placed on other devices, they would make agents choose commands that do not work. */
const LOCAL_ONLY = new Set([
  'pitter-3d',
  'pitter-browser',
  'pitter-capture',
  'pitter-design',
  'pitter-tools',
  'pitter-video',
])

/** Reads the files to give to other devices from the command folder inside the app. */
export function readInstallFiles(dir: string): InstallFiles {
  const read = (path: string) => readFileSync(join(dir, path), 'utf8')
  const skills = readdirSync(join(dir, 'stubs')).filter((s) => !LOCAL_ONLY.has(s))
  const paths = ['krill.mjs', ...skills.flatMap((s) => [`skills/${s}.md`, `stubs/${s}/SKILL.md`])].sort()
  // The command on other devices accepts the main file only under the name krill.mjs (install.ts in cli).
  const files = Object.fromEntries(paths.map((p) => [p, read(p === 'krill.mjs' ? 'pitter.mjs' : p)]))
  const version = createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 16)
  return { bundle: { version, files }, sh: read('install.sh'), ps1: read('install.ps1') }
}
