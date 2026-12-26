// Collects the licenses of bundled packages into one file. Stops the build if a package has an unknown license.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** metafile comes from esbuild, and the paths in it are relative to the current folder. */
export function notices(metafile) {
  const packages = new Map()
  for (const input of Object.keys(metafile.inputs)) {
    if (!input.includes('node_modules/')) continue
    let dir = dirname(resolve(input))
    // A folder may hold a package.json that only sets the module type, so look for one with a name.
    while (!name(dir)) dir = dirname(dir)
    packages.set(dir, name(dir))
  }
  const parts = [...packages].map(([dir, { name, version, license }]) => {
    const files = readdirSync(dir).filter((f) => /^(licen[sc]e|notice|third_party_notices)/i.test(f))
    if (!license && !files.length) throw new Error(`Package with an unknown license: ${name}`)
    const texts = files.sort().map((f) => readFileSync(join(dir, f), 'utf8').trim())
    return `# ${name} ${version} (${license ?? 'text below'})\n\n${texts.join('\n\n')}`
  })
  return `${parts.sort().join('\n\n---\n\n')}\n`
}

function name(dir) {
  const file = join(dir, 'package.json')
  const found = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
  return found?.name && found.version ? found : undefined
}
