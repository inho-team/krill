import { createHash } from 'node:crypto'

export const TASK_NAME = 'krill-daemon'

/** 이 설치 폴더의 작업이라는 표시. schtasks가 한글을 깨뜨려 돌려줄 수 있어 해시로 적는다. */
export const taskMark = (root: string) =>
  `krill-daemon:${createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 12)}`

const ENTITIES: Record<string, string> = { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }
export const escapeXml = (text: string) => text.replace(/[<>&"']/g, (c) => ENTITIES[c]!)

/**
 * 로그인할 때 launcher를 창 없이 켜는 작업.
 * conhost가 늘 종료 코드 0을 돌려줘 "실패하면 다시 시작"이 통하지 않는다.
 * 대신 1분마다 켜 보고, 켜져 있으면 IgnoreNew로 넘어간다(t3code의 방식, NOTICE.md).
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
