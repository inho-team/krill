export type DraftStore = { read(): string | undefined; write(text: string): void; remove(): void }

const SAVE_MS = 400
/** The oldest are dropped first. */
const KEEP = 50

/** Unsent text. It stays after leaving the screen or quitting the app. Deleted when sent. */
export class Drafts {
  private readonly all: Map<string, string>
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly store: DraftStore) {
    this.all = new Map(load(store))
  }

  get(key: string): string {
    return this.all.get(key) ?? ''
  }

  set(key: string, text: string): void {
    this.all.delete(key)
    if (text) this.all.set(key, text)
    if (this.all.size > KEEP) this.all.delete(this.all.keys().next().value!)
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.save(), SAVE_MS)
  }

  /** Saves without waiting. Called when the app goes to the background. */
  save(): void {
    clearTimeout(this.timer)
    try {
      this.store.write(JSON.stringify([...this.all]))
    } catch {
      // Even if it cannot be saved, the text on screen remains.
    }
  }

  clear(): void {
    clearTimeout(this.timer)
    this.all.clear()
    this.store.remove()
  }
}

function load(store: DraftStore): [string, string][] {
  try {
    const v: unknown = JSON.parse(store.read() ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is [string, string] => Array.isArray(x) && typeof x[1] === 'string') : []
  } catch {
    return []
  }
}
