// Usage: tsx conformance/pair-dev.ts <name> <address> [ssh target]
//        tsx conformance/pair-dev.ts <name> --stdin   (pass the `orca pair --json` output from that device through standard input)
import { readFileSync } from 'node:fs'
import { pairDevHost, savePairing } from './dev-hosts.js'

const [name, address, ssh] = process.argv.slice(2)
if (!name || !address) {
  console.error('Usage: tsx conformance/pair-dev.ts <name> <address> [ssh target] | <name> --stdin')
  process.exit(2)
}
const { deviceId } =
  address === '--stdin' ? await savePairing(name, readFileSync(0, 'utf8')) : await pairDevHost(name, address, ssh)
console.log(`Pairing saved: ${name} (device id ${deviceId?.slice(0, 8) ?? '?'}…)`)
