import type { VideoJob } from '@pitter/protocol'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

const OUTPUT_SUFFIXES = ['mp4', 'srt', 'narration.wav', 'mix.wav', 'render-log.json']

/** 렌더 하나가 남기는 파일. MP4와 이름이 같고 확장자만 다르다. */
export const outputPaths = (out: string) => OUTPUT_SUFFIXES.map((suffix) => out.replace(/\.mp4$/, '.' + suffix))

/** 이전 작업이 끝난 뒤 기본 이름을 고른다. MP4가 지워져도 기록과 부속 파일은 보존한다. */
export function defaultOutput(job: VideoJob, jobs: Iterable<VideoJob>): string {
  const used = new Set(Array.from(jobs, (j) => j.out))
  const dir = dirname(job.episode)
  const suffix = job.final ? '.publish.mp4' : '.mp4'
  for (let n = 1; ; n++) {
    const out = join(dir, (n === 1 ? 'out' : 'out-' + n) + suffix)
    if (!used.has(out) && !outputPaths(out).some((file) => existsSync(file))) return out
  }
}
