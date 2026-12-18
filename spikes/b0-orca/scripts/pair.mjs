// 사용법: node scripts/pair.mjs <호스트이름> '<orca://pair?...>' [access-link|mobile]
// 페어링 코드는 인자로만 받고 어디에도 기록하지 않는다. 결과 자격 정보는 ~/.krill-b0/hosts.json(0600).
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const [name, code, kind = 'access-link'] = process.argv.slice(2)
if (!name || !code) {
  console.error("사용법: node scripts/pair.mjs <호스트이름> '<orca://pair?...>' [access-link|mobile]")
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
  // orca 묶음은 따로 두고 가리킨다(배너 중복 방지).
  plugins: [{ name: 'orca-bundle-external', setup(b) { b.onResolve({ filter: /out\/orca\.mjs$/ }, () => ({ path: './orca.mjs', external: true })) } }],
  logLevel: 'silent'
})
const { pairFromCode } = await import(`${root}out/connect.mjs`)
const host = await pairFromCode(name, code, kind)
console.log(`페어링 저장: ${host.name} → ${host.connection.endpoint} (${host.pairingKind})`)
