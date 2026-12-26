import { DESIGN_RULES, type DesignRule, type DesignSize, type Measured, type MeasuredFocus } from '@pitter/protocol'
import { ActionError } from './errors.js'
import { INSTALL, READY } from './measure-page.js'

const NODES_MAX = 5000
const TABS_MAX = 40
/** 크기를 바꾼 것이 페이지에 닿기를 기다리는 시간. */
const SIZE_MS = 5000
const DARK = `matchMedia('(prefers-color-scheme: dark)').matches`

export type Probe = {
  /** 맨 위 문서에서 페이지와 떨어진 채 돌린다. */
  evaluate(code: string): Promise<unknown>
  media(features: { name: string; value: string }[]): Promise<void>
  tab(back?: boolean): Promise<void>
  pause(ms: number): Promise<void>
  /** 실행이 이미 멈췄어도 되돌리는 일을 한다. */
  cleanup(undo: (raw: Pick<Probe, 'evaluate' | 'media'>) => Promise<void>): Promise<void>
  /** 페이지가 바뀌어 생긴 실패인지. */
  gone(e: unknown): boolean
}

async function sized(p: Probe, size: DesignSize): Promise<void> {
  const until = Date.now() + SIZE_MS
  for (;;) {
    const now = (await p.evaluate('({ width: innerWidth, height: innerHeight })')) as DesignSize
    if (now.width === size.width && now.height === size.height) return
    if (Date.now() > until)
      throw new ActionError(
        'timeout',
        `화면이 ${size.width}×${size.height}이 되지 않았다. 지금은 ${now.width}×${now.height}이다.`,
      )
    await p.pause(50)
  }
}

/** 움직임을 줄인다. 다른 곳에서 흉내 내던 색 구성은 그대로 두고, 되돌릴 값을 준다. */
async function still(p: Probe) {
  const motion = { name: 'prefers-reduced-motion', value: 'reduce' }
  const before = await p.evaluate(DARK)
  await p.media([motion])
  if ((await p.evaluate(DARK)) === before) return []
  const scheme = [{ name: 'prefers-color-scheme', value: before ? 'dark' : 'light' }]
  await p.media([...scheme, motion])
  return scheme
}

type Tabbed = { focus: MeasuredFocus[]; missed: boolean }
async function tabs(p: Probe): Promise<Tabbed> {
  const call = (fn: string) => p.evaluate(`globalThis.pitterMeasure ? pitterMeasure.tab.${fn}() : 'gone'`)
  let missed = true
  try {
    let state = await call('start')
    let pressed = 0
    if (state === 'lead') {
      // 코드로 옮긴 포커스에는 표시가 나오지 않는다. 한 칸 갔다가 키로 돌아온다.
      await p.tab()
      await call('rest')
      await p.tab(true)
      pressed = 1
      state = await call('step')
    }
    for (; pressed < TABS_MAX && state === 'next'; pressed++) {
      await p.tab()
      state = await call('step')
    }
    missed = state !== 'done'
    const end = (await call('finish')) as { focus: MeasuredFocus[]; lost: boolean } | 'gone'
    return end === 'gone' ? { focus: [], missed: true } : { focus: end.focus, missed: missed || end.lost }
  } catch (e) {
    if (p.gone(e)) return { focus: [], missed: true }
    await p.cleanup((raw) =>
      raw.evaluate(`globalThis.pitterMeasure && pitterMeasure.tab.finish().then(() => 0)`).then(() => {}),
    )
    throw e
  }
}

const known = (ignore: string[] | undefined) =>
  ignore?.filter((r): r is DesignRule => DESIGN_RULES.includes(r as never))
const clean = <T extends { ignore?: DesignRule[] }>(x: T): T => {
  const { ignore, ...rest } = x
  const rules = known(ignore)
  return { ...rest, ...(rules?.length ? { ignore: rules } : {}) } as T
}

/** 페이지 하나를 지금 크기에서 잰다. focus면 Tab도 누른다. */
export async function measurePage(p: Probe, size: DesignSize, focus: boolean): Promise<Measured> {
  await sized(p, size)
  let scheme: { name: string; value: string }[] = []
  try {
    scheme = await still(p)
    await p.evaluate(READY)
    await p.evaluate(INSTALL)
    const m = (await p.evaluate(`pitterMeasure.measure(${NODES_MAX})`)) as Omit<Measured, 'size' | 'focus'>
    const t: Tabbed = focus ? await tabs(p) : { focus: [], missed: false }
    return {
      ...m,
      size,
      nodes: m.nodes.map(clean),
      focus: t.focus.map(clean),
      // 재지 못한 틀 안의 포커스도 보지 못했다.
      skipped: { ...m.skipped, focus: t.missed || (focus && m.skipped.frames > 0) },
    }
  } finally {
    await p.cleanup((raw) => raw.media(scheme))
  }
}
