import { DesktopOptions, defaultDesktopOptions } from '@pitter/protocol'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'

export function desktopOptions(file: string) {
  function load() {
    try {
      const data = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      const out = { ...defaultDesktopOptions }
      for (const [key, schema] of Object.entries(DesktopOptions.shape)) {
        const field = schema.safeParse(data[key])
        if (field.success) Object.assign(out, { [key]: field.data })
      }
      return out
    } catch {
      return { ...defaultDesktopOptions }
    }
  }
  let current = load()
  return {
    get: () => ({ ...current }),
    save(input: unknown) {
      const patch = DesktopOptions.partial().parse(input)
      const next = DesktopOptions.parse({ ...current, ...patch })
      writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 })
      renameSync(file + '.tmp', file)
      current = next
      return { ...current }
    },
  }
}

export function releaseAction(options: DesktopOptions, published: unknown, manual: boolean, now = Date.now()) {
  if (manual) return 'notify'
  if (options.automaticUpdateMode === 'off') return 'off'
  if (options.updateDelayDays) {
    const timestamp = typeof published === 'string' ? Date.parse(published) : NaN
    if (!Number.isFinite(timestamp) || now < timestamp + options.updateDelayDays * 86400000) return 'off'
  }
  return options.automaticUpdateMode
}

// 재시작해도 이미 검증한 설치 파일을 자동으로 또 받지 않는다. 수동 확인으로 다시 받을 수 있다.
export function verifiedRelease(file: string) {
  // 첫 줄은 해시, 둘째 줄은 받은 파일의 경로다. 0.5.0까지는 해시만 적었다.
  const read = () => {
    try {
      const text = readFileSync(file, 'utf8')
      const end = text.indexOf('\n')
      return end < 0 ? { digest: text } : { digest: text.slice(0, end), path: text.slice(end + 1) }
    } catch {
      return undefined
    }
  }
  return {
    matches: (digest: string) => read()?.digest === digest,
    /** 받아 둔 설치 파일. 지웠거나 다른 버전의 것이면 없다. 열기 전에 해시를 다시 확인해야 한다. */
    saved(digest: string) {
      const last = read()
      return last?.digest === digest && last.path && existsSync(last.path) ? last.path : undefined
    },
    remember(digest: string, path: string) {
      writeFileSync(file, digest + '\n' + path, { mode: 0o600 })
    },
  }
}
