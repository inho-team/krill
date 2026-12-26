import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

export type ProcessInfo = { pid: number; ppid: number; name: string; rssMb: number }

/** List of running processes. Paths may contain the user name, so only file names are kept. */
export async function processes(): Promise<ProcessInfo[]> {
  if (process.platform === 'win32') {
    const script =
      '@(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize) | ConvertTo-Json -Compress'
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
    })
    const rows = JSON.parse(stdout) as {
      ProcessId: number
      ParentProcessId: number
      Name: string
      WorkingSetSize: number
    }[]
    return rows.map((r) => ({
      pid: r.ProcessId,
      ppid: r.ParentProcessId,
      name: r.Name,
      rssMb: Math.round(r.WorkingSetSize / 1048576),
    }))
  }
  const { stdout } = await run('ps', ['-axo', 'pid=,ppid=,rss=,comm='], { maxBuffer: 32 * 1024 * 1024 })
  return stdout
    .trim()
    .split('\n')
    .map((line) => {
      const [, pid, ppid, rss, comm] = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line)!
      return { pid: Number(pid), ppid: Number(ppid), name: comm!.split('/').at(-1)!, rssMb: Math.round(Number(rss) / 1024) }
    })
}

export function descendants(all: ProcessInfo[], root: number): ProcessInfo[] {
  const found: ProcessInfo[] = []
  const seen = new Set([root])
  for (let i = 0, queue = [root]; i < queue.length; i++) {
    for (const p of all) {
      if (p.ppid !== queue[i] || seen.has(p.pid)) continue
      seen.add(p.pid)
      queue.push(p.pid)
      found.push(p)
    }
  }
  return found
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
