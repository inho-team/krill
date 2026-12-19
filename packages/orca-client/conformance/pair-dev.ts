// 사용법: tsx conformance/pair-dev.ts <이름> <주소> [ssh 대상]
//        tsx conformance/pair-dev.ts <이름> --stdin   (그 기기에서 받은 `orca pair --json` 출력을 표준 입력으로)
import { readFileSync } from 'node:fs'
import { pairDevHost, savePairing } from './dev-hosts.js'

const [name, address, ssh] = process.argv.slice(2)
if (!name || !address) {
  console.error('사용법: tsx conformance/pair-dev.ts <이름> <주소> [ssh 대상] | <이름> --stdin')
  process.exit(2)
}
const { deviceId } =
  address === '--stdin' ? await savePairing(name, readFileSync(0, 'utf8')) : await pairDevHost(name, address, ssh)
console.log(`페어링 저장: ${name} (기기 id ${deviceId?.slice(0, 8) ?? '?'}…)`)
