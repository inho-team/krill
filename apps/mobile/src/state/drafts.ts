export type DraftStore = { read(): string | undefined; write(text: string): void; remove(): void }

const SAVE_MS = 400
/** 오래된 것부터 버린다. */
const KEEP = 50

/** 쓰던 글. 화면을 나가거나 앱이 꺼져도 남는다. 보내면 지운다. */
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

  /** 기다리지 않고 저장한다. 앱이 뒤로 갈 때 부른다. */
  save(): void {
    clearTimeout(this.timer)
    try {
      this.store.write(JSON.stringify([...this.all]))
    } catch {
      // 저장하지 못해도 화면의 글은 남아 있다.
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
