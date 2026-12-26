import { readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** 렌더 직전에 문장별 WAV를 확인한다. 잘못된 회차 형식은 엔진이 진단한다. */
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
      // 접근할 수 없는 파일도 렌더에 쓸 수 없다.
    }
    missing.push(file)
    if (missing.length === 6) break
  }
  if (!missing.length) return
  const names = missing.slice(0, 5).join(', ') + (missing.length > 5 ? ' 등' : '')
  return `문장 음성이 없습니다. ${dir} 폴더에 ${names} 파일을 준비한 뒤 다시 검사해 주세요.`
}
