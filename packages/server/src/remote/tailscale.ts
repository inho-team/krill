import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

/** Pitter 전용 https 포트. 다른 serve 항목(443 등)은 건드리지 않는다. */
export const TAILSCALE_HTTPS_PORT = 47843
/** 다른 기기의 pitter 명령이 쓰는 https 포트. 폰 접속과 따로 켜고 끈다. */
export const CLI_HTTPS_PORT = 47844

export type TailscaleExec = (args: string[]) => Promise<string>
/** stopped: 주소는 알지만 꺼졌거나 로그인이 풀려 지금은 닿지 않는다. serve를 걸어 두면 켜질 때 붙는다. */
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

/** 이 컴퓨터의 tailscale CLI 실행기. 없으면 null. */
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
    if (!exec) throw new Error('tailscale CLI를 찾지 못했다. Tailscale 앱을 설치하고 로그인하세요.')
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
        if (!dns) return { ok: false, reason: 'error', error: 'tailscale status에 DNSName이 없다(로그인 확인)' }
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
