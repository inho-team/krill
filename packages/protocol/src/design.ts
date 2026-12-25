import * as z from 'zod'

// UI 검사(설계: pitter-design-check). 브라우저가 잰 값, 판정한 결과, 명령의 요청이다.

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

/** 페이지에서 읽은 요소 하나. 옳고 그름은 없다. */
export type MeasuredNode = {
  selector: string
  /** 묶을 때 쓰는 모양: 태그와 클래스. */
  shape: string
  /** 앞 40자. */
  text: string
  /** 맨 위 문서 기준의 자리(CSS px). */
  rect: { x: number; y: number; w: number; h: number }
  /** 글자가 있는 요소의 글자색. */
  color?: string
  /** 아래에서 위로 겹친 바탕색. 맨 아래는 불투명하다. 그림·그라데이션·흐림이 끼면 'unknown'. */
  grounds?: string[] | 'unknown'
  fontPx?: number
  weight?: number
  kind: 'heading' | 'control' | 'label' | 'text'
  disabled?: true
  /** 말줄임표와 스크롤 없이 잘린 폭과 높이(px). */
  cut?: { x: number; y: number }
  /** 누르는 요소. inline은 문장 속 링크다. seen은 스크롤 상자에 일부나 전부가 가려졌을 때 보이는 부분이다. */
  target?: { inline: boolean; seen?: { x: number; y: number; w: number; h: number } }
  /** 낱말 가운데에서 바뀐 줄. '저/장'처럼 앞뒤 글자를 적는다. */
  broken?: string[]
  /** 색을 스스로 정한 속성과 값. */
  paints?: Record<string, string>
  /** `data-design-ignore`에 적힌 규칙. */
  ignore?: DesignRule[]
}

/** Tab으로 간 요소. changed는 포커스 전과 겉모습이 다르다는 뜻이다. */
export type MeasuredFocus = Pick<MeasuredNode, 'selector' | 'shape' | 'text' | 'ignore'> & { changed: boolean }

/** 크기 하나에서 잰 값. */
export type Measured = {
  url: string
  size: DesignSize
  /** 문서와 창의 폭. wide는 창 밖으로 나간 요소의 선택자다. */
  document: { width: number; client: number; wide: string[] }
  nodes: MeasuredNode[]
  focus: MeasuredFocus[]
  /** 재지 못한 틀·canvas·요소의 수. focus는 끝까지 가지 못했다는 뜻이다. */
  skipped: { frames: number; canvas: number; nodes: number; focus: boolean }
}

const count = z.int().min(0)
export const DesignGroup = z.object({
  rule: DesignRule,
  level: z.enum(DESIGN_LEVELS),
  message: z.string(),
  /** 잰 값. 보여 줄 글이다. */
  value: z.string(),
  /** 문서에서 처음 나온 요소의 글자. */
  text: z.string(),
  /** 묶인 요소 전부. 첫째가 대표다. */
  selectors: z.array(z.string()).min(1),
  /** 한 화면에서 걸린 수. 크기마다 다르면 가장 큰 값이다. */
  count: z.int().min(1),
  /** 걸린 크기('390x844'). */
  sizes: z.array(z.string()).min(1),
})
export type DesignGroup = z.infer<typeof DesignGroup>

export const DesignConditions = z.object({
  url: z.string(),
  sizes: z.array(z.string()),
  rules: z.array(DesignRule),
  /** 견준 색. DESIGN.md가 없으면 null. */
  palette: z.array(z.string()).nullable(),
})
export type DesignConditions = z.infer<typeof DesignConditions>

export const DesignReport = z.object({
  version: z.literal(1),
  conditions: DesignConditions,
  groups: z.array(DesignGroup),
  /** 재거나 판정하지 못한 수. 통과로 세지 않는다. */
  unknown: z.object({
    contrast: count,
    token: count,
    frames: count,
    canvas: count,
    nodes: count,
    focus: z.boolean(),
  }),
  /** 표시로 숨긴 지적의 수. */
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
  /** 재기 전에 기다릴 요소. 브라우저 명령의 대상 표기다. */
  waitFor: z.string().min(1).max(2000).optional(),
}
/** 주소를 임시 공간에서 열거나, 에이전트가 이미 연 페이지를 잰다. */
export const CliDesignCheck = z.union([
  z.object({ url: z.string().min(1).max(8192), ...conditions }).strict(),
  z.object({ space: z.string().min(1).max(200), page: z.string().regex(/^p[1-9]\d*$/), ...conditions }).strict(),
])
export type CliDesignCheck = z.infer<typeof CliDesignCheck>

export const CliDesignChecked = z.object({
  report: DesignReport,
  /** 크기마다 찍은 화면(base64 PNG)과 실제로 열려 있던 주소. 로그인 화면으로 옮겨 갔는지 알 수 있다. */
  shots: z.array(z.object({ size: z.string(), url: z.string(), png: z.string() })),
})
export type CliDesignChecked = z.infer<typeof CliDesignChecked>
