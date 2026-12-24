import * as z from 'zod'
export const WindowsShell = z.enum(['powershell.exe', 'pwsh.exe', 'cmd.exe', 'wsl.exe', 'git-bash'])
export type WindowsShell = z.infer<typeof WindowsShell>
export const ShellPath = z
  .string()
  .startsWith('/')
  .max(4096)
  .refine((value) => !/[\r\n\0]/.test(value))
export const PosixProfile = z
  .object({
    file: ShellPath,
    args: z
      .array(
        z
          .string()
          .min(1)
          .max(4096)
          .refine((value) => !/[\r\n\0]/.test(value)),
      )
      .max(64)
      .optional(),
  })
  .strict()
export type PosixProfile = z.infer<typeof PosixProfile>
export const WslDistro = z
  .string()
  .max(128)
  .regex(/^[a-zA-Z0-9_][a-zA-Z0-9._ -]*$/)
  .refine((s) => s === s.trim())
export const ShellChoice = z
  .object({ shell: WindowsShell.nullable(), posix: PosixProfile.optional(), wslDistro: WslDistro.optional() })
  .strict()
  .refine((v) => (!v.posix || !v.shell) && (!v.wslDistro || v.shell === 'wsl.exe'))
export type ShellChoice = z.infer<typeof ShellChoice>
export type TerminalShellInfo = ShellChoice & {
  posixShells?: string[]
  supportsWslDistro?: boolean
  provider: 'orca' | 'daemon'
  choices: WindowsShell[]
  current?: WindowsShell
  windows: boolean
}
