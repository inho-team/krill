// 터미널·에이전트 e2e용 실제 Pitter 서버(PITTER_E2E_HOST=<적합성 시험 기기 이름>).
// - orca에 새 페어링을 만들지 않고 ~/.krill-dev에 저장해 둔 적합성 시험 연결을 다시 쓴다.
// - 트리에는 숨긴 시험 저장소(krill-conformance)만 보이게 해 실사용 저장소가 화면·캡처에 나오지 않게 한다.
// - 시작할 때 시험 워크트리 하나를 만들고, SIGTERM을 받으면 시험 워크트리를 지우고 닫는다.
import { rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as orca from '../../../packages/orca-client/src/index.js'
import { loadDevHost, prepareDevHome } from '../../../packages/orca-client/conformance/dev-hosts.js'
import {
  destroyScratchWorktrees,
  prepareScratchWorktree,
  SCRATCH_REPO,
} from '../../../packages/orca-client/conformance/scratch.js'
import { startPitterServer } from '../../../packages/server/src/index.js'
import { realOrcaDeps } from '../../../packages/server/src/orca/orca-deps.js'
import { systemTailscaleExec } from '../../../packages/server/src/remote/tailscale.js'
import { E2E_EXT_PORT, E2E_PHONE_MINUTE_MS, E2E_PORT, E2E_TOKEN } from './real-env.js'

/** 다른 기기를 이 컴퓨터인 것처럼 시험할 때 쓰는 가짜 조작 코드. */
const CONTROL_CODE = 'orca://pair?e2e-control'
const hostName = process.env.PITTER_E2E_HOST
if (!hostName) throw new Error('PITTER_E2E_HOST가 없다.')
// 포트를 따로 고른 시험은 데이터 폴더도 따로 쓴다(서로 지우지 않게).
const dataDir = process.env.PITTER_E2E_PORT ? `/tmp/krill-b1a-e2e-${E2E_PORT}` : '/tmp/krill-b1a-e2e'
rmSync(dataDir, { recursive: true, force: true })
prepareDevHome()
const conn = loadDevHost(hostName)
const scratch = await prepareScratchWorktree(conn)

const real = realOrcaDeps()
/** 트리에 보일 시험 저장소. PR 시험은 GitHub에 올린 시험 저장소를 고른다. */
const SHOWN_REPO = process.env.PITTER_E2E_REPO ?? SCRATCH_REPO
const isScratch = (s: { worktreeId: string }) => s.worktreeId === scratch.id
// 기기 칸도 시험 기기(krill-conf-sim-*, krill-conf-avd-*)만 보인다. 실사용 시뮬레이터·AVD는 목록에 나오지 않는다.
const isConfDevice = (name: string) => name.startsWith('krill-conf-')
const server = await startPitterServer({
  dataDir,
  sessionToken: E2E_TOKEN,
  port: E2E_PORT,
  webRoot: fileURLToPath(new URL('../dist', import.meta.url)),
  log: () => {},
  externalPort: E2E_EXT_PORT,
  phoneMinuteMs: E2E_PHONE_MINUTE_MS,
  // 가짜 tailscale: 상태만 답하고 serve는 아무것도 하지 않는다(실 Tailscale을 건드리지 않는다).
  // 시뮬레이터 확인 때만 PITTER_E2E_TAILSCALE=real로 실제 serve를 켠다(끝나면 끈다).
  tailscale:
    process.env.PITTER_E2E_TAILSCALE === 'real'
      ? systemTailscaleExec()
      : async (args) =>
          args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'krill-e2e.example.ts.net.' } }) : '',
  orca: {
    ...real,
    // 적합성 시험 연결의 클라이언트 키를 그대로 쓴다.
    setOrcaClientHome: () => {},
    localPairingCode: async () => 'e2e',
    ...(hostName === 'macbook'
      ? {}
      : {
          localControlPairing: async () => ({ code: CONTROL_CODE, deviceId: 'e2e' }),
          revokeLocalPairing: async () => {},
        }),
    pairFromCode: async (code) => {
      // 앱 조작을 켤 때의 조작 전용 페어링. 이 컴퓨터는 진짜로 만들고, 다른 기기는 저장해 둔 조작 연결을 쓴다.
      if (code === CONTROL_CODE) return { connection: loadDevHost(`${hostName}-cu`), status: undefined as never }
      if (code !== 'e2e') return await real.pairFromCode(code)
      const status = await orca.callOrca(conn, 'status.get', undefined, orca.OrcaStatusShape)
      return { connection: conn, status }
    },
    // 에이전트 목록도 시험 워크트리 세션만 보인다(실사용 대화가 화면·캡처에 나오지 않게).
    listOpenAgents: async (c) => {
      const r = await real.listOpenAgents(c)
      return { ...r, agents: r.agents.filter(isScratch) }
    },
    subscribeAgentStatus: (c, hostId, sink) =>
      real.subscribeAgentStatus(c, hostId, {
        ...sink,
        onSnapshot: (list) => sink.onSnapshot(list.filter(isScratch)),
        onStatus: (s) => isScratch(s) && sink.onStatus(s),
      }),
    emulator: {
      ...real.emulator,
      listDevices: async (c) => (await real.emulator.listDevices(c)).filter((d) => isConfDevice(d.name)),
      // PITTER_E2E_ANDROID=1: 그 기기의 orca가 SDK를 못 찾아도(ANDROID_HOME이 없는 경로 등) 터널 adb로 시험 AVD를 찾는다.
      availability: async (c) => {
        const a = await real.emulator.availability(c)
        return process.env.PITTER_E2E_ANDROID === '1' && !a.android.sdkFound
          ? { ...a, android: { sdkFound: true, message: 'Ready' } }
          : a
      },
    },
    // 터널 adb의 켜진 에뮬레이터도 시험 AVD만 보인다(다른 세션의 에뮬레이터는 읽기만 하고 숨긴다).
    adb: (open) => {
      const adb = real.adb(open)
      return Object.assign(Object.create(adb) as typeof adb, {
        devices: async () => {
          const out = []
          for (const d of await adb.devices())
            if (d.state === 'device' && isConfDevice(await adb.avdName(d.serial).catch(() => ''))) out.push(d)
          return out
        },
      })
    },
    listRepos: async (c) =>
      (await real.listRepos(c))
        .filter((r) => r.path.replace(/\\/g, '/').endsWith(`/${SHOWN_REPO}`))
        .map((r) => ({ ...r, hidden: false })),
  },
})
if (server.port !== E2E_PORT) throw new Error(`포트 ${E2E_PORT}를 쓸 수 없다(받은 포트 ${server.port}).`)
await fetch(`${server.url}/api/v1/hosts/local`, {
  method: 'POST',
  headers: { authorization: `Bearer ${E2E_TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'E2E' }),
})
// 외부 접속을 켜고 복원 지연을 가장 짧게(1분 = 2초) 둔다.
await fetch(`${server.url}/api/v1/remote`, {
  method: 'PATCH',
  headers: { authorization: `Bearer ${E2E_TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify({ enabled: true, restoreMinutes: 1 }),
})
console.log(`e2e 서버 준비: ${server.url}`)

let closing = false
const shutdown = async () => {
  if (closing) return
  closing = true
  // 실제 serve를 켰으면 끈다.
  if (process.env.PITTER_E2E_TAILSCALE === 'real')
    await fetch(`${server.url}/api/v1/remote`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${E2E_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    }).catch(() => undefined)
  await destroyScratchWorktrees(conn).catch((e: unknown) => console.error('시험 워크트리 정리 실패', e))
  await server.close()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown())
process.on('SIGINT', () => void shutdown())
