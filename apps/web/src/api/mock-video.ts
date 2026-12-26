import type { ServerMessage, VideoJob, VideoSnapshot } from '@pitter/protocol'
import { ApiFailure, type PitterClient } from './client.js'

const DIR = '/projects/videos/hello'

/** A fake video engine. A new render advances little by little and finishes. */
export function createMockVideo(emit: (m: ServerMessage) => void, now = Date.now()): PitterClient['video'] {
  const status = { engine: true, ffmpeg: true, whisper: false, uv: true, sculta: true }
  let jobs: VideoJob[] = [
    {
      id: 'v-done',
      kind: 'render',
      episode: `${DIR}/episode.json`,
      status: 'done',
      out: `${DIR}/out.mp4`,
      outputs: [
        { name: 'out.mp4', bytes: 4_812_300 },
        { name: 'out.srt', bytes: 1_240 },
        { name: 'out.narration.wav', bytes: 1_536_000 },
        { name: 'out.mix.wav', bytes: 1_536_000 },
        { name: 'out.render-log.json', bytes: 18_400 },
      ],
      createdAt: now - 3 * 3600_000,
      startedAt: now - 3 * 3600_000,
      endedAt: now - 3 * 3600_000 + 42_000,
    },
    {
      id: 'v-failed',
      kind: 'render',
      episode: '/projects/videos/prices/episode.json',
      final: true,
      status: 'failed',
      error: { code: 2, message: 'scene 3 (chart): unknown field `text`\nline n07 is not used by any scene' },
      createdAt: now - 3600_000,
      startedAt: now - 3600_000,
      endedAt: now - 3600_000 + 900,
    },
  ]
  const snap = (): VideoSnapshot => ({ status, jobs: [...jobs] })
  const put = (job: VideoJob) => {
    jobs = jobs.some((j) => j.id === job.id) ? jobs.map((j) => (j.id === job.id ? job : j)) : [...jobs, job]
    emit({ v: 1, type: 'video.changed', ...snap() })
    return job
  }
  const find = (id: string) => {
    const job = jobs.find((j) => j.id === id)
    if (!job) throw new ApiFailure({ code: 'not_found', message: 'No such job' })
    return job
  }
  let seq = 0
  return {
    snapshot: async () => snap(),
    check: async (q) =>
      q.episode.includes('broken')
        ? {
            ok: false,
            lines: 4,
            scenes: 5,
            audio: 'ok',
            errors: [{ code: 'unknown_field', scene: 2, message: 'unknown field `text`' }],
            warnings: [],
          }
        : {
            ok: true,
            lines: 4,
            scenes: 5,
            audio: 'ok',
            totalSecs: 8.2,
            errors: [],
            warnings: [{ code: 'no_bgm', message: 'no background music' }],
          },
    create: async (q) => {
      const id = `v-new-${++seq}`
      const total = 240
      const started = Date.now()
      const dir = q.episode.replace(/\/[^/]*$/, '')
      const name = q.kind === 'render' && q.final ? 'out.publish.mp4' : 'out.mp4'
      const job = put({
        id,
        kind: q.kind,
        episode: q.episode,
        ...(q.kind === 'render' && q.final ? { final: true } : {}),
        status: 'running',
        progress: { frame: 0, total },
        createdAt: started,
        startedAt: started,
      })
      const step = (frame: number) =>
        setTimeout(() => {
          const cur = jobs.find((j) => j.id === id)
          if (cur?.status !== 'running') return
          if (frame < total) {
            put({ ...cur, progress: { frame, total } })
            step(frame + 60)
          } else
            put({
              ...cur,
              status: 'done',
              progress: { frame: total, total },
              out: `${dir}/${name}`,
              outputs: [{ name, bytes: 2_400_000 }],
              endedAt: Date.now(),
            })
        }, 400)
      step(60)
      return job
    },
    cancel: async (id) => {
      const job = find(id)
      return job.status === 'running' || job.status === 'queued'
        ? put({ ...job, status: 'canceled', endedAt: Date.now() })
        : job
    },
    link: async (id, name) => {
      find(id)
      // There is no file to play. Only the address shape matches the server's.
      return { url: `/video-file/mock-${id}-${encodeURIComponent(name)}`, expiresAt: Date.now() + 600_000 }
    },
  }
}
