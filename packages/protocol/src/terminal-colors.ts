import * as z from 'zod'

export const ansiKeys = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightMagenta',
  'brightCyan',
  'brightWhite',
] as const
export const terminalColorKeys = [
  'foreground',
  'background',
  'cursor',
  'cursorAccent',
  'selectionBackground',
  'selectionForeground',
  ...ansiKeys,
] as const
export type TerminalColorKey = (typeof terminalColorKeys)[number]
const hex = z.string().regex(/^#[0-9a-f]{6}$/i)
export const TerminalColors = z.partialRecord(z.enum([...terminalColorKeys, 'bold']), hex)
export type TerminalColors = z.infer<typeof TerminalColors>
export const ThemeColors = TerminalColors.refine((c) => !!c.foreground && !!c.background && ansiKeys.some((k) => c[k]))
const CustomTheme = z
  .object({
    id: z.uuid(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(96)
      .regex(/^[^\r\n\0]+$/),
    source: z.enum(['manual', 'warp', 'ghostty']),
    terminal: ThemeColors,
  })
  .strict()
export type CustomTheme = z.infer<typeof CustomTheme>
export const ColorFields = {
  terminalColorOverrides: TerminalColors,
  terminalColorOverridesLight: TerminalColors,
  terminalDividerColorDark: hex.nullable(),
  terminalDividerColorLight: hex.nullable(),
  terminalCustomThemes: z
    .array(CustomTheme)
    .max(200)
    .refine(
      (a) =>
        new Set(a.map((t) => t.id)).size === a.length && new Set(a.map((t) => t.name.toLowerCase())).size === a.length,
    ),
  terminalCustomDark: z.uuid().nullable(),
  terminalCustomLight: z.uuid().nullable(),
}
export const defaultTerminalColors = {
  terminalColorOverrides: {},
  terminalColorOverridesLight: {},
  terminalDividerColorDark: null,
  terminalDividerColorLight: null,
  terminalCustomThemes: [],
  terminalCustomDark: null,
  terminalCustomLight: null,
} satisfies { [K in keyof typeof ColorFields]: z.infer<(typeof ColorFields)[K]> }
