import * as z from 'zod'

/** 이 컴퓨터의 파일 경로. 서버가 절대 경로인지와 파일이 있는지 다시 확인한다. */
const FilePath = z.string().trim().min(1).max(1024)

/** 오래 도는 일의 종류. render는 MP4를 만들고 split은 통짜 녹음을 문장별 WAV로 나눈다. */
export const VIDEO_JOB_KINDS = ['render', 'split'] as const
export type VideoJobKind = (typeof VIDEO_JOB_KINDS)[number]

export const VideoJobStatus = z.enum(['queued', 'running', 'done', 'failed', 'canceled'])
export type VideoJobStatus = z.infer<typeof VideoJobStatus>

/** 명령을 부른 에이전트 세션. 구분용일 뿐 신원 증명이 아니다. */
const me = z.string().min(1).max(200).optional()

export const VideoJob = z.object({
  id: z.string(),
  kind: z.enum(VIDEO_JOB_KINDS),
  /** episode.json 절대 경로. */
  episode: z.string(),
  /** 게시본(장면 번호 없음)인가. render에만 있다. */
  final: z.boolean().optional(),
  status: VideoJobStatus,
  progress: z.object({ frame: z.number(), total: z.number() }).optional(),
  /** 만든 MP4의 절대 경로. render가 끝나면 있다. */
  out: z.string().optional(),
  /** 산출물 파일 이름과 크기. 모두 out과 같은 폴더에 있다. */
  outputs: z.array(z.object({ name: z.string(), bytes: z.number() })).optional(),
  /** 엔진 종료 코드와 엔진이 낸 문구. */
  error: z.object({ code: z.number().nullable(), message: z.string() }).optional(),
  /** 끝났지만 확인할 것(분할 일치도가 낮은 문장). */
  warning: z.string().optional(),
  me,
  /** me로 찾은 세션. 목록을 보낼 때 붙인다. */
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
      /** 문장별 WAV 폴더. 없으면 episode가 정한 폴더. */
      audio: FilePath.optional(),
      /** 출력 MP4. 없으면 episode 옆의 out.mp4, 게시본은 out.publish.mp4. */
      out: FilePath.optional(),
      final: z.boolean().optional(),
      me,
    })
    .strict(),
  z
    .object({
      kind: z.literal('split'),
      episode: FilePath,
      /** 통짜 녹음 WAV. */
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
  /** 장면 번호(0부터). */
  scene: z.number().optional(),
  line: z.string().optional(),
  message: z.string(),
})
export type VideoIssue = z.infer<typeof VideoIssue>

export const VideoCheck = z.object({
  ok: z.boolean(),
  lines: z.number().optional(),
  scenes: z.number().optional(),
  /** 문장 WAV 상태. none이면 시각 검사를 건너뛰었다. */
  audio: z.enum(['ok', 'none', 'partial']).optional(),
  totalSecs: z.number().optional(),
  errors: z.array(VideoIssue),
  warnings: z.array(VideoIssue),
})
export type VideoCheck = z.infer<typeof VideoCheck>

export const VideoFrameRequest = z
  .object({
    episode: FilePath,
    /** 초(12.5) 또는 n03.start, n03.end-0.3, n19@단어. */
    at: z.string().trim().min(1).max(120),
    /** 출력 PNG. */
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
  /** 장면 번호(0부터). */
  scene: z.number(),
  kind: z.string().nullable(),
  /** 영상 전체 길이(초). */
  totalSecs: z.number(),
})
export type VideoFrame = z.infer<typeof VideoFrame>

export const VideoDraftRequest = z.object({ episode: FilePath }).strict()
export type VideoDraftRequest = z.infer<typeof VideoDraftRequest>
export const VideoDraft = z.object({ audio: z.string(), lines: z.number(), totalSecs: z.number() })
export type VideoDraft = z.infer<typeof VideoDraft>

export const VideoModelRequest = z.object({ model: FilePath, out: FilePath.optional() }).strict()
export type VideoModelRequest = z.infer<typeof VideoModelRequest>
/** `.sculta`로 만든 GLB. 부품 이름은 `model3d`의 `node`에 적는 이름이고, 크기는 mm다. */
export const VideoModel = z.object({
  out: z.string(),
  parts: z.array(z.object({ name: z.string(), size: z.tuple([z.number(), z.number(), z.number()]), tris: z.number() })),
  /** 형상 점검의 지적. 종류마다 하나로 묶는다. 실패는 아니다. */
  notes: z.array(z.object({ code: z.string(), message: z.string(), parts: z.array(z.string()) })),
})
export type VideoModel = z.infer<typeof VideoModel>

/** 이 컴퓨터에 엔진과 준비물이 있는가. whisper와 uv는 split에만, sculta(와 node)는 model에만 필요하다. */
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
/** 산출물을 받을 주소. 인증 없이 열리며 잠시 뒤 만료된다. */
export const VideoLink = z.object({ url: z.string(), expiresAt: z.number() })
export type VideoLink = z.infer<typeof VideoLink>

/** 끝난 작업을 이만큼만 남긴다. 산출물 파일은 지우지 않는다. */
export const VIDEO_JOBS_KEPT = 50
/** `pitter video wait`가 한 번에 기다리는 최대 시간(초). */
export const VIDEO_WAIT_MAX_SEC = 50
export const VideoWaitRequest = z.object({ seconds: z.number().int().min(0).max(VIDEO_WAIT_MAX_SEC) }).strict()
