import * as z from 'zod'
import { BrowserPageAction } from './browser-agent.js'
import { DesignSize } from './design.js'
import { SKINS } from './skins.js'

// 화면 캡처(설계: pitter-cli-parity). 켜 둔 화면이 아니라 예시 데이터로 따로 연 화면을 찍는다.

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

/** 화면을 연 뒤에 시킬 수 있는 동작. 주소 이동, 파일 올리기, 코드 실행은 받지 않는다. */
export const CaptureStep = BrowserPageAction.refine((a) => (STEPS as readonly string[]).includes(a.do), {
  error: `쓸 수 있는 동작: ${STEPS.join(', ')}`,
})
export type CaptureStep = z.infer<typeof CaptureStep>

/** 웹의 `demo-screens.json`에 적은 화면 하나. */
export const DemoScreen = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]*$/),
    name: z.object({ ko: z.string().min(1), en: z.string().min(1) }).strict(),
    /** mock과 lang 말고 더 붙일 주소 값. 예: chat=markdown */
    query: z.record(z.string(), z.string()).default({}),
    size: DesignSize.optional(),
    steps: z.array(CaptureStep).default([]),
    /** 이 요소가 보이면 준비된 것이다. */
    ready: z.string().min(1),
  })
  .strict()
export type DemoScreen = z.infer<typeof DemoScreen>
export const DemoScreens = z.array(DemoScreen).min(1)

export const CAPTURE_SHOTS_MAX = 12
export const CAPTURE_SIZE: DesignSize = { width: 1440, height: 900 }

const shots = (steps: readonly CaptureStep[]) =>
  // 끝에 찍기가 없으면 마지막 화면을 한 장 더 찍는다.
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
      .refine((s) => shots(s) <= CAPTURE_SHOTS_MAX, { error: `한 번에 ${CAPTURE_SHOTS_MAX}장까지 찍는다.` })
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
  /** at은 화면을 연 때부터의 시각(ms). png는 base64다. */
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
