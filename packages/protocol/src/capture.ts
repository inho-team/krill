import * as z from 'zod'
import { BrowserPageAction } from './browser-agent.js'
import { DesignSize } from './design.js'
import { SKINS } from './skins.js'

// Screen capture (design: pitter-cli-parity). Pictures show a separate screen with sample data, not the running one.

const STEPS = [
  'click',
  'hover',
  'fill',
  'press',
  'select',
  'scroll',
  'drag',
  'waitForText',
  'waitForSelector',
  'screenshot',
] as const satisfies readonly BrowserPageAction['do'][]

/** Actions allowed after the screen opens. Navigation, file upload and code execution are refused. */
export const CaptureStep = BrowserPageAction.refine((a) => (STEPS as readonly string[]).includes(a.do), {
  error: `Allowed actions: ${STEPS.join(', ')}`,
})
export type CaptureStep = z.infer<typeof CaptureStep>

/** One screen in the web app's `demo-screens.json`. */
export const DemoScreen = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]*$/),
    name: z.object({ ko: z.string().min(1), en: z.string().min(1) }).strict(),
    /** Extra query values besides mock and lang, such as chat=markdown. */
    query: z.record(z.string(), z.string()).default({}),
    size: DesignSize.optional(),
    steps: z.array(CaptureStep).default([]),
    /** The screen is ready once this element is visible. */
    ready: z.string().min(1),
  })
  .strict()
export type DemoScreen = z.infer<typeof DemoScreen>
export const DemoScreens = z.array(DemoScreen).min(1)

export const CAPTURE_SHOTS_MAX = 12
export const CAPTURE_SIZE: DesignSize = { width: 1440, height: 900 }

const shots = (steps: readonly CaptureStep[]) =>
  // Without a final screenshot step, one more picture is taken at the end.
  steps.filter((s) => s.do === 'screenshot').length + (steps.at(-1)?.do === 'screenshot' ? 0 : 1)

export const CliCaptureShot = z
  .object({
    screen: z.string().min(1).max(80),
    size: DesignSize.optional(),
    lang: z.enum(['ko', 'en']).default('ko'),
    skin: z.enum(SKINS).optional(),
    theme: z.enum(['dark', 'light']).optional(),
    steps: z
      .array(CaptureStep)
      .max(60)
      .refine((s) => shots(s) <= CAPTURE_SHOTS_MAX, { error: `At most ${CAPTURE_SHOTS_MAX} pictures per capture.` })
      .default([]),
  })
  .strict()
export type CliCaptureShot = z.infer<typeof CliCaptureShot>
export const captureCount = (q: Pick<CliCaptureShot, 'steps'>) => shots(q.steps)

export const CliCaptureScreens = z.object({
  screens: z.array(z.object({ id: z.string(), name: z.object({ ko: z.string(), en: z.string() }), size: DesignSize })),
})
export type CliCaptureScreens = z.infer<typeof CliCaptureScreens>

export const CliCaptured = z.object({
  screen: z.string(),
  name: z.string(),
  size: DesignSize,
  /** at is the time in ms since the screen opened. png is base64. */
  shots: z.array(z.object({ png: z.string(), at: z.number() })).min(1),
})
export type CliCaptured = z.infer<typeof CliCaptured>

export const CAPTURE_MENUS = ['app', 'tray', 'page'] as const
export type CaptureMenu = (typeof CAPTURE_MENUS)[number]
export type MenuLine = {
  label: string
  keys?: string | undefined
  enabled: boolean
  checked?: boolean | undefined
  items?: MenuLine[] | undefined
}
export const MenuLine: z.ZodType<MenuLine> = z.object({
  label: z.string(),
  keys: z.string().optional(),
  enabled: z.boolean(),
  checked: z.boolean().optional(),
  get items() {
    return z.array(MenuLine).optional()
  },
})
export const CliCaptureMenu = z.object({ menu: z.array(MenuLine) })
export type CliCaptureMenu = z.infer<typeof CliCaptureMenu>
