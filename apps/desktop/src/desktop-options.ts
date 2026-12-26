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

// After a restart, do not automatically download an installer that was already verified. A manual check can download it again.
export function verifiedRelease(file: string) {
  // The first line is the hash, the second the path of the downloaded file. Up to 0.5.0 only the hash was written.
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
    /** The downloaded installer. None if it was deleted or belongs to another version. Its hash must be checked again before opening. */
    saved(digest: string) {
      const last = read()
      return last?.digest === digest && last.path && existsSync(last.path) ? last.path : undefined
    },
    remember(digest: string, path: string) {
      writeFileSync(file, digest + '\n' + path, { mode: 0o600 })
    },
  }
}
