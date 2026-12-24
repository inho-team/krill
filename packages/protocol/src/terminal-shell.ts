import * as z from 'zod'
export const WindowsShell = z.enum(['powershell.exe', 'pwsh.exe', 'cmd.exe', 'wsl.exe', 'git-bash'])
export type WindowsShell = z.infer<typeof WindowsShell>
export const ShellChoice = z.object({ shell: WindowsShell.nullable() }).strict()
export type TerminalShellInfo = {
  provider: 'orca' | 'daemon'
  choices: WindowsShell[]
  shell: WindowsShell | null
  current?: WindowsShell
  windows: boolean
}
