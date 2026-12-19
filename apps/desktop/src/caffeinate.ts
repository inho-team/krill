/** caffeinate(잠자기 막기, 시안 4.0.6절). 기본 켜짐. Electron powerSaveBlocker를 주입받아 시험한다. */
export type Blocker = {
  start(type: 'prevent-app-suspension'): number
  stop(id: number): void
  isStarted(id: number): boolean
}

export function createCaffeinate(opts: {
  blocker: Blocker
  load(): boolean | undefined
  save(on: boolean): void
}): { get(): boolean; set(on: boolean): boolean } {
  let id: number | undefined
  const on = () => id !== undefined && opts.blocker.isStarted(id)
  const apply = (want: boolean) => {
    if (want && !on()) id = opts.blocker.start('prevent-app-suspension')
    if (!want && id !== undefined) {
      opts.blocker.stop(id)
      id = undefined
    }
  }
  apply(opts.load() ?? true)
  return {
    get: on,
    set(want) {
      apply(want)
      opts.save(want)
      return on()
    },
  }
}
