import type { ScreenLauncher } from './hub.js'

/** Runs a command and returns its output. On failure, throws an error containing stderr. It must limit its own time. */
export type Exec = (file: string, args: string[]) => Promise<string>

export const SCREEN_LABEL = 'dev.krill.screen'
/** The name of the screen permission in macOS settings, and the text used to say where it is. */
export const SCREEN_PERMISSION = 'Screen & System Audio Recording'
export const SCREEN_PERMISSION_PLACE = `${SCREEN_PERMISSION} (Screen Recording on older macOS)`
/** Commands that clear the app's permission records. Without the bundle ID, the permissions of every app are cleared. */
const PERMISSION_RESETS = ['ScreenCapture', 'Accessibility'].map((service) => ['reset', service, SCREEN_LABEL])
export const RESET_COMMANDS = PERMISSION_RESETS.map((args) => `  tccutil ${args.join(' ')}`).join('\n')
/** Time for an app whose socket closed to end on its own. */
const GRACE_MS = 3000
const POLL_MS = 100

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** The launchd domain of the logged-in user. */
export const launchDomain = () => `gui/${process.getuid!()}`
export const launchTarget = (label: string) => `${launchDomain()}/${label}`

/** State of an item loaded into launchd. none if it is not loaded. An unknown state counts as still there. */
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
 * When the app's executable changes, the old record no longer matches but still shows as on in the settings, and toggling it does not help. Clearing it allows a new request.
 * If one fails, the rest are still cleared. true if all were cleared.
 */
export async function resetPermissions(exec: Exec, log: (line: string) => void): Promise<boolean> {
  let done = true
  for (const args of PERMISSION_RESETS) {
    await exec('tccutil', args).catch((e: Error) => {
      done = false
      log(`Could not clear the permission records: ${e.message}`)
    })
  }
  return done
}

/** Starts `krill Screen` through launchd, so that it uses the app's own screen permission and not that of whoever started it. */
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
      // kickstart does nothing if it is running. Use -k to replace an app left by a daemon that has ended.
      const left = (await agentState(exec, SCREEN_LABEL)) === 'running'
      await exec('launchctl', ['kickstart', ...(left ? ['-k'] : []), target])
    },
    stop: async () => {
      if (await gone()) return
      // Fails if it ended in the meantime. The result is checked again below.
      await exec('launchctl', ['kill', 'SIGTERM', target]).catch(() => undefined)
      if (!(await gone())) throw Object.assign(new Error('The screen app does not end'), { code: 'stop_timeout' })
    },
  }
}
