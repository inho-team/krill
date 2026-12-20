import type { ScreenLauncher } from './hub.js'

/** 명령을 실행하고 출력을 돌려준다. 실패하면 stderr를 담은 오류가 난다. 스스로 시간을 제한해야 한다. */
export type Exec = (file: string, args: string[]) => Promise<string>

export const SCREEN_LABEL = 'dev.krill.screen'
/** macOS 설정에 나오는 화면 권한의 이름과, 위치를 알려 줄 때 쓰는 글. */
export const SCREEN_PERMISSION = '화면 및 시스템 오디오 녹음'
export const SCREEN_PERMISSION_PLACE = `${SCREEN_PERMISSION}(옛 macOS는 화면 기록)`
/** 앱의 권한 기록을 지우는 명령. 번들 ID가 빠지면 모든 앱의 권한이 지워진다. */
const PERMISSION_RESETS = ['ScreenCapture', 'Accessibility'].map((service) => ['reset', service, SCREEN_LABEL])
export const RESET_COMMANDS = PERMISSION_RESETS.map((args) => `  tccutil ${args.join(' ')}`).join('\n')
/** 소켓이 닫힌 앱이 스스로 끝날 시간. */
const GRACE_MS = 3000
const POLL_MS = 100

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** 로그인한 사용자의 launchd 영역. */
export const launchDomain = () => `gui/${process.getuid!()}`
export const launchTarget = (label: string) => `${launchDomain()}/${label}`

/** launchd에 올린 것의 상태. 올리지 않았으면 none. 모르는 상태는 남아 있는 것으로 본다. */
export async function agentState(exec: Exec, label: string): Promise<'none' | 'idle' | 'running'> {
  try {
    const printed = await exec('launchctl', ['print', launchTarget(label)])
    return /^\tstate = not running$/m.test(printed) ? 'idle' : 'running'
  } catch (e) {
    if ((e as Error).message.includes('Could not find service')) return 'none'
    throw e
  }
}

/**
 * 앱의 실행 파일이 바뀌면 옛 기록은 맞지 않는데 설정에는 켜진 것으로 남고, 껐다 켜도 낫지 않는다. 지우면 새로 청할 수 있다.
 * 하나가 실패해도 나머지를 지운다. 모두 지웠으면 true.
 */
export async function resetPermissions(exec: Exec, log: (line: string) => void): Promise<boolean> {
  let done = true
  for (const args of PERMISSION_RESETS) {
    await exec('tccutil', args).catch((e: Error) => {
      done = false
      log(`권한 기록을 지우지 못했다: ${e.message}`)
    })
  }
  return done
}

/** `krill Screen`을 launchd로 띄운다. 그래야 띄운 쪽이 아니라 앱 자신의 화면 권한을 쓴다. */
export function macLauncher(exec: Exec, graceMs = GRACE_MS): ScreenLauncher {
  const target = launchTarget(SCREEN_LABEL)
  const gone = async () => {
    for (const until = Date.now() + graceMs; ; await sleep(POLL_MS)) {
      const state = await agentState(exec, SCREEN_LABEL).catch(() => 'running')
      if (state !== 'running') return true
      if (Date.now() >= until) return false
    }
  }
  return {
    start: async () => {
      // 떠 있으면 kickstart가 아무 일도 하지 않는다. 끝난 데몬이 남긴 앱은 -k로 바꾼다.
      const left = (await agentState(exec, SCREEN_LABEL)) === 'running'
      await exec('launchctl', ['kickstart', ...(left ? ['-k'] : []), target])
    },
    stop: async () => {
      if (await gone()) return
      // 그 사이에 끝났으면 실패한다. 결과는 아래에서 다시 본다.
      await exec('launchctl', ['kill', 'SIGTERM', target]).catch(() => undefined)
      if (!(await gone())) throw Object.assign(new Error('화면 앱이 끝나지 않는다'), { code: 'stop_timeout' })
    },
  }
}
