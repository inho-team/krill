import type { VideoJob } from '@pitter/protocol'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

const OUTPUT_SUFFIXES = ['mp4', 'srt', 'narration.wav', 'mix.wav', 'render-log.json']

/** Files left by one render. Same name as the MP4, with different extensions. */
export const outputPaths = (out: string) => OUTPUT_SUFFIXES.map((suffix) => out.replace(/\.mp4$/, '.' + suffix))

/** Chooses a default name after the previous job ends. Even if the MP4 was deleted, its record and companion files are kept. */
export function defaultOutput(job: VideoJob, jobs: Iterable<VideoJob>): string {
  const used = new Set(Array.from(jobs, (j) => j.out))
  const dir = dirname(job.episode)
  const suffix = job.final ? '.publish.mp4' : '.mp4'
  for (let n = 1; ; n++) {
    const out = join(dir, (n === 1 ? 'out' : 'out-' + n) + suffix)
    if (!used.has(out) && !outputPaths(out).some((file) => existsSync(file))) return out
  }
}
