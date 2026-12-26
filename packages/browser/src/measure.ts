import { DESIGN_RULES, type DesignRule, type DesignSize, type Measured, type MeasuredFocus } from '@pitter/protocol'
import { ActionError } from './errors.js'
import { INSTALL, READY } from './measure-page.js'

const NODES_MAX = 5000
const TABS_MAX = 40
/** How long to wait for a size change to reach the page. */
const SIZE_MS = 5000
const DARK = `matchMedia('(prefers-color-scheme: dark)').matches`

export type Probe = {
  /** Runs in the top document, isolated from the page. */
  evaluate(code: string): Promise<unknown>
  media(features: { name: string; value: string }[]): Promise<void>
  tab(back?: boolean): Promise<void>
  pause(ms: number): Promise<void>
  /** Does the restoring even if the run has already stopped. */
  cleanup(undo: (raw: Pick<Probe, 'evaluate' | 'media'>) => Promise<void>): Promise<void>
  /** Whether the failure came from the page changing. */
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
        `The screen did not become ${size.width}×${size.height}. It is now ${now.width}×${now.height}.`,
      )
    await p.pause(50)
  }
}

/** Reduces motion. Keeps a color scheme emulated elsewhere, and returns the value to restore. */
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
      // Focus moved by code shows no indicator. Go one step ahead and come back with the keyboard.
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

/** Measures one page at its current size. With focus, presses Tab too. */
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
      // Focus inside frames that could not be measured was not seen either.
      skipped: { ...m.skipped, focus: t.missed || (focus && m.skipped.frames > 0) },
    }
  } finally {
    await p.cleanup((raw) => raw.media(scheme))
  }
}
