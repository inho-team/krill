import * as z from 'zod'

/** A file path on this computer. The server checks again that it is absolute and that the file exists. */
const FilePath = z.string().trim().min(1).max(1024)

/** Kinds of long-running jobs. render makes an MP4, and split divides one long recording into a WAV per sentence. */
export const VIDEO_JOB_KINDS = ['render', 'split'] as const
export type VideoJobKind = (typeof VIDEO_JOB_KINDS)[number]

export const VideoJobStatus = z.enum(['queued', 'running', 'done', 'failed', 'canceled'])
export type VideoJobStatus = z.infer<typeof VideoJobStatus>

/** The agent session that called the command. Only for telling callers apart, not proof of identity. */
const me = z.string().min(1).max(200).optional()

export const VideoJob = z.object({
  id: z.string(),
  kind: z.enum(VIDEO_JOB_KINDS),
  /** Absolute path of episode.json. */
  episode: z.string(),
  /** Whether it is the publish version (without scene numbers). Only for render. */
  final: z.boolean().optional(),
  status: VideoJobStatus,
  progress: z.object({ frame: z.number(), total: z.number() }).optional(),
  /** Absolute path of the MP4. Present once render finishes. */
  out: z.string().optional(),
  /** Names and sizes of the output files. All are in the same folder as out. */
  outputs: z.array(z.object({ name: z.string(), bytes: z.number() })).optional(),
  /** Engine exit code and the message from the engine. */
  error: z.object({ code: z.number().nullable(), message: z.string() }).optional(),
  /** Finished, but with something to check (sentences with a low split match). */
  warning: z.string().optional(),
  me,
  /** The session found from me. Added when sending the list. */
  session: z.object({ hostId: z.string(), sessionId: z.string() }).optional(),
  createdAt: z.number(),
  startedAt: z.number().optional(),
  endedAt: z.number().optional(),
})
export type VideoJob = z.infer<typeof VideoJob>

export const isVideoJobOver = (s: VideoJobStatus) => s === 'done' || s === 'failed' || s === 'canceled'

export const VideoJobCreate = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('render'),
      episode: FilePath,
      /** Folder of WAVs per sentence. If absent, the folder set by the episode. */
      audio: FilePath.optional(),
      /** Output MP4. If absent, out.mp4 next to the episode, or out.publish.mp4 for the publish version. */
      out: FilePath.optional(),
      final: z.boolean().optional(),
      me,
    })
    .strict(),
  z
    .object({
      kind: z.literal('split'),
      episode: FilePath,
      /** The WAV of the one long recording. */
      take: FilePath,
      me,
    })
    .strict(),
])
export type VideoJobCreate = z.infer<typeof VideoJobCreate>

export const VideoCheckRequest = z
  .object({ episode: FilePath, audio: FilePath.optional(), deep: z.boolean().optional() })
  .strict()
export type VideoCheckRequest = z.infer<typeof VideoCheckRequest>

const VideoIssue = z.object({
  code: z.string(),
  /** Scene number (from 0). */
  scene: z.number().optional(),
  line: z.string().optional(),
  message: z.string(),
})
export type VideoIssue = z.infer<typeof VideoIssue>

export const VideoCheck = z.object({
  ok: z.boolean(),
  lines: z.number().optional(),
  scenes: z.number().optional(),
  /** State of the sentence WAVs. With none, the timing check was skipped. */
  audio: z.enum(['ok', 'none', 'partial']).optional(),
  totalSecs: z.number().optional(),
  errors: z.array(VideoIssue),
  warnings: z.array(VideoIssue),
})
export type VideoCheck = z.infer<typeof VideoCheck>

export const VideoFrameRequest = z
  .object({
    episode: FilePath,
    /** Seconds (12.5), or n03.start, n03.end-0.3, n19@word. */
    at: z.string().trim().min(1).max(120),
    /** Output PNG. */
    out: FilePath,
    audio: FilePath.optional(),
    final: z.boolean().optional(),
  })
  .strict()
export type VideoFrameRequest = z.infer<typeof VideoFrameRequest>

export const VideoFrame = z.object({
  out: z.string(),
  time: z.number(),
  frame: z.number(),
  /** Scene number (from 0). */
  scene: z.number(),
  kind: z.string().nullable(),
  /** Length of the whole video (seconds). */
  totalSecs: z.number(),
})
export type VideoFrame = z.infer<typeof VideoFrame>

export const VideoDraftRequest = z.object({ episode: FilePath }).strict()
export type VideoDraftRequest = z.infer<typeof VideoDraftRequest>
export const VideoDraft = z.object({ audio: z.string(), lines: z.number(), totalSecs: z.number() })
export type VideoDraft = z.infer<typeof VideoDraft>

export const VideoModelRequest = z.object({ model: FilePath, out: FilePath.optional() }).strict()
export type VideoModelRequest = z.infer<typeof VideoModelRequest>
/** GLB made from `.sculta`. Part names are the names to write in `node` of `model3d`, and sizes are in mm. */
export const VideoModel = z.object({
  out: z.string(),
  parts: z.array(z.object({ name: z.string(), size: z.tuple([z.number(), z.number(), z.number()]), tris: z.number() })),
  /** Findings of the shape check, grouped into one per kind. Not a failure. */
  notes: z.array(z.object({ code: z.string(), message: z.string(), parts: z.array(z.string()) })),
})
export type VideoModel = z.infer<typeof VideoModel>

/** Whether this computer has the engine and what it needs. whisper and uv are only needed for split, and sculta (with node) only for model. */
export const VideoStatus = z.object({
  engine: z.boolean(),
  ffmpeg: z.boolean(),
  whisper: z.boolean(),
  uv: z.boolean(),
  sculta: z.boolean(),
})
export type VideoStatus = z.infer<typeof VideoStatus>

export const VideoSnapshot = z.object({ status: VideoStatus, jobs: z.array(VideoJob) })
export type VideoSnapshot = z.infer<typeof VideoSnapshot>
export type VideoServerMessage = { v: 1; type: 'video.changed' } & VideoSnapshot

export const VideoLinkRequest = z.object({ name: z.string().min(1).max(200) }).strict()
/** Address for downloading an output. It opens without authentication and expires after a while. */
export const VideoLink = z.object({ url: z.string(), expiresAt: z.number() })
export type VideoLink = z.infer<typeof VideoLink>

/** Keeps only this many finished jobs. Output files are not deleted. */
export const VIDEO_JOBS_KEPT = 50
/** Longest time `pitter video wait` waits at once (seconds). */
export const VIDEO_WAIT_MAX_SEC = 50
export const VideoWaitRequest = z.object({ seconds: z.number().int().min(0).max(VIDEO_WAIT_MAX_SEC) }).strict()
