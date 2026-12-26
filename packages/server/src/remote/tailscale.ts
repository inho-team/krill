import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

/** The https port only for Pitter. Other serve entries (such as 443) are left alone. */
export const TAILSCALE_HTTPS_PORT = 47843
/** The https port used by the pitter command on other devices. Turned on and off separately from phone access. */
export const CLI_HTTPS_PORT = 47844

export type TailscaleExec = (args: string[]) => Promise<string>
/** stopped: the address is known, but it is off or signed out and cannot be reached now. With serve set up, it attaches when turned on. */
export type TailscaleStatus =
  { ok: true; url: string; stopped?: true } | { ok: false; reason: 'missing' | 'error'; error?: string }
export type Tailscale = {
  status(): Promise<TailscaleStatus>
  serve(localPort: number): Promise<void>
  unserve(): Promise<void>
}

const STOPPED = ['Stopped', 'NeedsLogin', 'NeedsMachineAuth', 'InUseOtherUser']

const CANDIDATES = [
  '/usr/local/bin/tailscale',
  '/opt/homebrew/bin/tailscale',
  '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
]

/** Runs this computer's tailscale CLI. null if missing. */
export function systemTailscaleExec(): TailscaleExec | null {
  const bin = CANDIDATES.find((p) => existsSync(p))
  if (!bin) return null
  return (args) =>
    new Promise((resolve, reject) =>
      execFile(bin, args, { timeout: 15_000 }, (err, stdout, stderr) =>
        err ? reject(new Error(`tailscale ${args[0]}: ${String(stderr || err.message).trim()}`)) : resolve(stdout),
      ),
    )
}

export function createTailscale(exec: TailscaleExec | null, httpsPort = TAILSCALE_HTTPS_PORT): Tailscale {
  const need = () => {
    if (!exec) throw new Error('Could not find the tailscale CLI. Install the Tailscale app and sign in.')
    return exec
  }
  return {
    status: async () => {
      if (!exec) return { ok: false, reason: 'missing' }
      try {
        const s = JSON.parse(await exec(['status', '--json'])) as {
          BackendState?: string
          Self?: { DNSName?: string }
        }
        const dns = s.Self?.DNSName?.replace(/\.$/, '')
        if (!dns)
          return { ok: false, reason: 'error', error: 'tailscale status has no DNSName (check that you are signed in)' }
        const stopped = STOPPED.includes(s.BackendState ?? '')
        return { ok: true, url: `https://${dns}:${httpsPort}`, ...(stopped ? { stopped } : {}) }
      } catch (e) {
        return { ok: false, reason: 'error', error: (e as Error).message }
      }
    },
    serve: async (localPort) => {
      await need()(['serve', '--bg', `--https=${httpsPort}`, `http://127.0.0.1:${localPort}`])
    },
    unserve: async () => {
      await need()(['serve', `--https=${httpsPort}`, 'off'])
    },
  }
}
