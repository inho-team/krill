// Usage: node scripts/pair.mjs <host-name> '<orca://pair?...>' [access-link|mobile]
// The pairing code is taken only as an argument and recorded nowhere. The resulting credentials go to ~/.krill-b0/hosts.json (0600).
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const [name, code, kind = 'access-link'] = process.argv.slice(2)
if (!name || !code) {
  console.error("Usage: node scripts/pair.mjs <host-name> '<orca://pair?...>' [access-link|mobile]")
  process.exit(2)
}
const root = fileURLToPath(new URL('..', import.meta.url))
execFileSync(process.execPath, ['scripts/bundle-report.mjs'], { cwd: root, stdio: 'ignore' })
const { build } = await import('esbuild')
await build({
  entryPoints: [`${root}src/connect.ts`],
  outfile: `${root}out/connect.mjs`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  // Keep the orca bundle separate and point to it (avoids a duplicate banner).
  plugins: [{ name: 'orca-bundle-external', setup(b) { b.onResolve({ filter: /out\/orca\.mjs$/ }, () => ({ path: './orca.mjs', external: true })) } }],
  logLevel: 'silent'
})
const { pairFromCode } = await import(`${root}out/connect.mjs`)
const host = await pairFromCode(name, code, kind)
console.log(`Pairing saved: ${host.name} → ${host.connection.endpoint} (${host.pairingKind})`)
