import * as z from 'zod'
export const delayChoices = [0, 1, 3, 7, 14, 30] as const
export const DesktopOptions = z.strictObject({
  showMenuBarIcon: z.boolean(),
  minimizeToTrayOnClose: z.boolean(),
  automaticUpdateMode: z.enum(['off', 'notify', 'auto']),
  updateDelayDays: z.literal(delayChoices),
})
export type DesktopOptions = z.infer<typeof DesktopOptions>
export const defaultDesktopOptions: DesktopOptions = {
  showMenuBarIcon: true,
  minimizeToTrayOnClose: true,
  automaticUpdateMode: 'notify',
  updateDelayDays: 0,
}
