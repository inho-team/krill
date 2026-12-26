import { readFileSync, writeFileSync } from 'node:fs'

/** 절전 방지. 기본 켜짐. Electron powerSaveBlocker를 주입받아 시험한다. */
export type AwakeMode = 'on' | 'agents' | 'off'
/** screen: 막는 동안 화면도 켜 둔다. */
export type AwakeSetting = { mode: AwakeMode; screen: boolean }
export type AwakeState = AwakeSetting & {
  /** 지금 잠자기를 막고 있는지. agents는 이 컴퓨터에서 일하는 에이전트가 있을 때만 막는다. */
  active: boolean
}

type BlockerType = 'prevent-app-suspension' | 'prevent-display-sleep'
export type Blocker = {
  start(type: BlockerType): number
  stop(id: number): void
  isStarted(id: number): boolean
}

/** 저장한 값이나 화면이 보낸 값. 예전에는 켜짐 여부(on)만 저장했다. 모르는 값이면 undefined. */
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
  /** 이 컴퓨터에서 일하는 에이전트 수가 바뀌었다. */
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
