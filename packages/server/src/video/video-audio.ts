import { readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** Checks the WAV of each sentence right before rendering. The engine diagnoses an invalid episode format. */
export function missingSentenceAudio(episode: string, audio?: string): string | undefined {
  let data: unknown
  try {
    data = JSON.parse(readFileSync(episode, 'utf8'))
  } catch {
    return undefined
  }
  if (!data || typeof data !== 'object' || !('lines' in data) || !Array.isArray(data.lines)) return
  const configured = 'audio_dir' in data && typeof data.audio_dir === 'string' ? data.audio_dir : 'audio'
  const dir = audio ?? resolve(dirname(episode), configured)
  const missing: string[] = []
  for (const line of data.lines) {
    const id: unknown = line?.id
    if (typeof id !== 'string' || !id || /[/\\\0]/.test(id)) continue
    const file = id + '.wav'
    try {
      if (statSync(join(dir, file), { throwIfNoEntry: false })?.isFile()) continue
    } catch {
      // A file that cannot be accessed cannot be used for rendering either.
    }
    missing.push(file)
    if (missing.length === 6) break
  }
  if (!missing.length) return
  const names = missing.slice(0, 5).join(', ') + (missing.length > 5 ? ' and more' : '')
  return `Sentence audio is missing. Put ${names} in the ${dir} folder, then check again.`
}
