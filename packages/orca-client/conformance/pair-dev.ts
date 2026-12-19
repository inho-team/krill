// 사용법: node conformance/pair-dev.ts <이름> <주소> [ssh 대상]
import { pairDevHost } from './dev-hosts.js'

const [name, address, ssh] = process.argv.slice(2)
if (!name || !address) {
  console.error('사용법: node conformance/pair-dev.ts <이름> <주소> [ssh 대상]')
  process.exit(2)
}
const { deviceId } = await pairDevHost(name, address, ssh)
console.log(`페어링 저장: ${name} (기기 id ${deviceId?.slice(0, 8) ?? '?'}…)`)
