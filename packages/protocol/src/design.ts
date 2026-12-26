import * as z from 'zod'

// UI checks (design: pitter-design-check). The values measured by the browser, the judged results and the CLI's requests.

export const DESIGN_RULES = ['contrast', 'overflow', 'clip', 'target', 'focus', 'ko-break', 'token'] as const
export const DesignRule = z.enum(DESIGN_RULES)
export type DesignRule = z.infer<typeof DesignRule>
export const DESIGN_LEVELS = ['error', 'warn', 'note'] as const
export type DesignLevel = (typeof DESIGN_LEVELS)[number]

export const DesignSize = z.object({
  width: z.int().min(280).max(3840),
  height: z.int().min(400).max(2400),
})
export type DesignSize = z.infer<typeof DesignSize>
export const DESIGN_SIZES_MAX = 4

/** One element read from the page. Nothing here says right or wrong. */
export type MeasuredNode = {
  selector: string
  /** Shape used for grouping: the tag and the classes. */
  shape: string
  /** First 40 characters. */
  text: string
  /** Position relative to the top document (CSS px). */
  rect: { x: number; y: number; w: number; h: number }
  /** Text color of an element that has text. */
  color?: string
  /** Background color composited from bottom to top. The bottom is opaque. 'unknown' if an image, gradient or blur is involved. */
  grounds?: string[] | 'unknown'
  fontPx?: number
  weight?: number
  kind: 'heading' | 'control' | 'label' | 'text'
  disabled?: true
  /** Width and height cut off without an ellipsis or scrolling (px). */
  cut?: { x: number; y: number }
  /** A clickable element. inline is a link inside a sentence. seen is the visible part when a scroll box hides some or all of it. */
  target?: { inline: boolean; seen?: { x: number; y: number; w: number; h: number } }
  /** Lines that broke in the middle of a word. Written with the characters on both sides, like 'sa/ve'. */
  broken?: string[]
  /** Properties and values where the element sets its own color. */
  paints?: Record<string, string>
  /** Rules written in `data-design-ignore`. */
  ignore?: DesignRule[]
}

/** An element reached with Tab. changed means it looks different from before the focus. */
export type MeasuredFocus = Pick<MeasuredNode, 'selector' | 'shape' | 'text' | 'ignore'> & { changed: boolean }

/** Values measured at one size. */
export type Measured = {
  url: string
  size: DesignSize
  /** Width of the document and the window. wide holds the selectors of elements that go outside the window. */
  document: { width: number; client: number; wide: string[] }
  nodes: MeasuredNode[]
  focus: MeasuredFocus[]
  /** Number of frames, canvases and elements that could not be measured. focus means that not all were seen. */
  skipped: { frames: number; canvas: number; nodes: number; focus: boolean }
}

const count = z.int().min(0)
export const DesignGroup = z.object({
  rule: DesignRule,
  level: z.enum(DESIGN_LEVELS),
  message: z.string(),
  /** The measured value, as text to show. */
  value: z.string(),
  /** Text of the first such element in the document. */
  text: z.string(),
  /** All grouped elements. The first represents them. */
  selectors: z.array(z.string()).min(1),
  /** Number of hits on one screen. The largest value if it differs by size. */
  count: z.int().min(1),
  /** Sizes with hits ('390x844'). */
  sizes: z.array(z.string()).min(1),
})
export type DesignGroup = z.infer<typeof DesignGroup>

export const DesignConditions = z.object({
  url: z.string(),
  sizes: z.array(z.string()),
  rules: z.array(DesignRule),
  /** The colors compared against. null if there is no DESIGN.md. */
  palette: z.array(z.string()).nullable(),
})
export type DesignConditions = z.infer<typeof DesignConditions>

export const DesignReport = z.object({
  version: z.literal(1),
  conditions: DesignConditions,
  groups: z.array(DesignGroup),
  /** Number that could not be measured or judged. Not counted as passing. */
  unknown: z.object({
    contrast: count,
    token: count,
    frames: count,
    canvas: count,
    nodes: count,
    focus: z.boolean(),
  }),
  /** Number of findings hidden by a mark. */
  ignored: count,
})
export type DesignReport = z.infer<typeof DesignReport>

const conditions = {
  sizes: z.array(DesignSize).min(1).max(DESIGN_SIZES_MAX),
  rules: z.array(DesignRule).min(1).max(DESIGN_RULES.length),
  palette: z
    .array(z.string().regex(/^#[0-9a-f]{6}$/))
    .max(500)
    .nullable(),
  /** Elements to wait for before measuring. Uses the target notation of the browser command. */
  waitFor: z.string().min(1).max(2000).optional(),
}
/** Opens the address in a temporary space, or measures a page the agent already opened. */
export const CliDesignCheck = z.union([
  z.object({ url: z.string().min(1).max(8192), ...conditions }).strict(),
  z.object({ space: z.string().min(1).max(200), page: z.string().regex(/^p[1-9]\d*$/), ...conditions }).strict(),
])
export type CliDesignCheck = z.infer<typeof CliDesignCheck>

export const CliDesignChecked = z.object({
  report: DesignReport,
  /** The screen taken at each size (base64 PNG) and the address that was really open. Shows whether it moved to a login screen. */
  shots: z.array(z.object({ size: z.string(), url: z.string(), png: z.string() })),
})
export type CliDesignChecked = z.infer<typeof CliDesignChecked>
