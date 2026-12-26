import { readFileSync, writeFileSync } from 'node:fs'

/** Sleep prevention. On by default. Electron's powerSaveBlocker is injected for testing. */
export type AwakeMode = 'on' | 'agents' | 'off'
/** screen: also keep the screen on while blocking. */
export type AwakeSetting = { mode: AwakeMode; screen: boolean }
export type AwakeState = AwakeSetting & {
  /** Whether sleep is being blocked now. agents blocks only while an agent is working on this computer. */
  active: boolean
}

type BlockerType = 'prevent-app-suspension' | 'prevent-display-sleep'
export type Blocker = {
  start(type: BlockerType): number
  stop(id: number): void
  isStarted(id: number): boolean
}

/** A stored value or one sent by the screen. Earlier versions stored only whether it was on (on). undefined for an unknown value. */
export function readAwake(raw: unknown): AwakeSetting | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const v = raw as { on?: unknown; mode?: unknown; screen?: unknown }
  if (v.mode === 'on' || v.mode === 'agents' || v.mode === 'off') return { mode: v.mode, screen: v.screen === true }
  return typeof v.on === 'boolean' ? { mode: v.on ? 'on' : 'off', screen: false } : undefined
}

/** The settings file. A missing or broken file falls back to the default. */
export const awakeFile = (file: string) => ({
  load: (): unknown => {
    try {
      return JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      return undefined
    }
  },
  save: (s: AwakeSetting) => writeFileSync(file, JSON.stringify(s)),
})

export function createCaffeinate(opts: { blocker: Blocker; load(): unknown; save(s: AwakeSetting): void }): {
  get(): AwakeState
  set(s: AwakeSetting): AwakeState
  /** The number of agents working on this computer changed. */
  working(count: number): void
} {
  let setting = readAwake(opts.load()) ?? { mode: 'on', screen: false }
  let agents = 0
  let held: { id: number; type: BlockerType } | undefined
  const active = () => held !== undefined && opts.blocker.isStarted(held.id)
  const apply = () => {
    const want = setting.mode === 'on' || (setting.mode === 'agents' && agents > 0)
    const type: BlockerType = setting.screen ? 'prevent-display-sleep' : 'prevent-app-suspension'
    if (want && active() && held?.type === type) return
    if (held && active()) opts.blocker.stop(held.id)
    held = want ? { id: opts.blocker.start(type), type } : undefined
  }
  apply()
  const get = () => ({ ...setting, active: active() })
  return {
    get,
    set(s) {
      setting = s
      apply()
      opts.save(s)
      return get()
    },
    working(count) {
      agents = count
      apply()
    },
  }
}
