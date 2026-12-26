import { createHash } from 'node:crypto'

export const TASK_NAME = 'krill-daemon'

/** Marks the task as belonging to this install folder. Written as a hash because schtasks may return Korean text garbled. */
export const taskMark = (root: string) =>
  `krill-daemon:${createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 12)}`

const ENTITIES: Record<string, string> = { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }
export const escapeXml = (text: string) => text.replace(/[<>&"']/g, (c) => ENTITIES[c]!)

/**
 * The task that starts the launcher without a window at login.
 * conhost always returns exit code 0, so "restart on failure" does not work.
 * Instead it tries to start every minute, and IgnoreNew skips it if already running (the approach used by t3code, NOTICE.md).
 */
export function taskXml(opts: {
  userId: string
  conhost: string
  node: string
  launcher: string
  root: string
}): string {
  const user = escapeXml(opts.userId)
  const args = ['--headless', ...[opts.node, opts.launcher, opts.root].map((p) => `"${p}"`)].join(' ')
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Source>${taskMark(opts.root)}</Source>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <UserId>${user}</UserId>
    </LogonTrigger>
    <TimeTrigger>
      <StartBoundary>2000-01-01T00:00:00</StartBoundary>
      <Repetition>
        <Interval>PT1M</Interval>
      </Repetition>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${user}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${escapeXml(opts.conhost)}</Command>
      <Arguments>${escapeXml(args)}</Arguments>
      <WorkingDirectory>${escapeXml(opts.root)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`
}
