import * as z from 'zod'
import { looksSecret, safeToolPath } from './bot-tool.js'

// 3D 장면(설계: pitter-3d-tab). 명령과 서버가 같은 규칙으로 폴더를 검사한다.

export const SCENE_MANIFEST = 'scene.json'
export const SCENE_MAX_FILES = 64
export const SCENE_MAX_BYTES = 20 * 1024 * 1024
/** 장면마다 남기는 판 수. */
export const SCENE_KEEP_VERSIONS = 10
const TYPES = /\.(json|js|png|jpg|webp|glb)$/

export const SceneName = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)

const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\r\n\0]*$/)
const meters = z.number().min(-5000).max(5000)
const degrees = z.number().min(-360).max(360)
const amount = z.number().min(0).max(2)

export const SceneManifest = z
  .object({
    /** 키트의 큰 판 번호. */
    kit: z.literal(1),
    name: SceneName,
    title: line(80),
    /** 빼면 빈 장면에서 시작한다. start는 [동쪽 m, 남쪽 m, 보는 방향(북 0, 동 90)]이다. */
    place: z
      .object({
        id: SceneName,
        start: z.union([z.tuple([meters, meters]), z.tuple([meters, meters, degrees])]).optional(),
      })
      .strict()
      .optional(),
    /** 1이 보통이고 0이면 없다. */
    traffic: amount.optional(),
    people: amount.optional(),
    snow: amount.optional(),
    signs: amount.optional(),
    /** 가져온 모형과 그림의 출처. 탭에 항상 보인다. */
    credits: z.array(line(200)).max(20).optional(),
  })
  .strict()
export type SceneManifest = z.infer<typeof SceneManifest>

/** 경로 → base64 내용. */
export const SceneFiles = z.record(z.string(), z.base64())
export type SceneFiles = z.infer<typeof SceneFiles>

/** 올린 장면을 받을 수 없다. 이유를 에이전트에게 그대로 보여 준다. */
export class SceneRefused extends Error {}

/** base64 글이 담은 바이트 수. */
const sizeOf = (b64: string) => (b64.length / 4) * 3 - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0)
export const sceneBytes = (files: SceneFiles): number => Object.values(files).reduce((n, f) => n + sizeOf(f), 0)

function textOf(path: string, b64: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
  } catch {
    throw new SceneRefused(`UTF-8 글 파일이 아니다: ${path}`)
  }
}

/** 장면 폴더의 규칙을 확인하고 설명 파일을 돌려준다. */
export function checkSceneFiles(files: SceneFiles): SceneManifest {
  const paths = Object.keys(files)
  if (paths.length > SCENE_MAX_FILES) throw new SceneRefused(`파일이 ${SCENE_MAX_FILES}개를 넘는다.`)
  if (sceneBytes(files) > SCENE_MAX_BYTES)
    throw new SceneRefused(`파일을 합쳐 ${SCENE_MAX_BYTES / 1024 / 1024}MB를 넘는다.`)
  const seen = new Set<string>()
  for (const p of paths) {
    if (!safeToolPath(p)) throw new SceneRefused(`받을 수 없는 경로다: ${p.slice(0, 80)}`)
    if (!TYPES.test(p)) throw new SceneRefused(`받지 않는 파일이다: ${p}. json, js, png, jpg, webp, glb만 된다.`)
    if (seen.has(p.toLowerCase())) throw new SceneRefused(`대소문자만 다른 경로가 있다: ${p}`)
    seen.add(p.toLowerCase())
    if (/\.(json|js)$/.test(p) && looksSecret(textOf(p, files[p]!)))
      throw new SceneRefused(`토큰이나 키로 보이는 값이 있다: ${p}. 빼고 다시 올린다.`)
  }
  const raw = files[SCENE_MANIFEST]
  if (raw === undefined) throw new SceneRefused(`${SCENE_MANIFEST}이 없다.`)
  let data: unknown
  try {
    data = JSON.parse(textOf(SCENE_MANIFEST, raw))
  } catch (e) {
    if (e instanceof SceneRefused) throw e
    throw new SceneRefused(`${SCENE_MANIFEST}이 JSON이 아니다.`)
  }
  const parsed = SceneManifest.safeParse(data)
  if (parsed.success) return parsed.data
  const issue = parsed.error.issues[0]
  const keys = issue?.code === 'unrecognized_keys' ? issue.keys.join(', ') : ''
  throw new SceneRefused(
    keys
      ? `${SCENE_MANIFEST}에 모르는 칸이 있다: ${keys.slice(0, 200)}`
      : `${SCENE_MANIFEST}의 ${issue?.path.join('.') || '내용'}을 확인한다.`,
  )
}

/** 해시를 낼 글. 경로 순서와 무관하게 같은 내용이면 같다. */
export const sceneCanonical = (files: SceneFiles): string =>
  JSON.stringify(
    Object.keys(files)
      .sort()
      .map((p) => [p, files[p]]),
  )

export const SceneVersion = z.object({
  n: z.number(),
  hash: z.string(),
  title: z.string(),
  files: z.number(),
  bytes: z.number(),
  at: z.number(),
})
export type SceneVersion = z.infer<typeof SceneVersion>
/** 장면 하나. 판은 오래된 것부터다. */
export const Scene = z.object({ name: SceneName, versions: z.array(SceneVersion).min(1), createdAt: z.number() })
export type Scene = z.infer<typeof Scene>

/** available이 false면 이 앱에 장면 키트가 없다. */
export type SceneSnapshot = { available: boolean; scenes: Scene[] }
export type SceneServerMessage = { v: 1; type: 'scenes.changed' } & SceneSnapshot

// 명령 경로

export const CliSceneSave = z.object({ files: SceneFiles }).strict()
export const CliSceneSaved = z.object({ scene: Scene, n: z.number(), same: z.boolean() })
export type CliSceneSaved = z.infer<typeof CliSceneSaved>
export const CliSceneSource = z.object({ name: SceneName, n: z.number(), files: SceneFiles })
export type CliSceneSource = z.infer<typeof CliSceneSource>

/** 찍을 자리. height를 주면 떠서 본다. */
export const SceneSpot = z
  .object({
    x: meters,
    z: meters,
    heading: degrees,
    height: z.number().min(1).max(1000).optional(),
    pitch: z.number().min(-80).max(50).optional(),
  })
  .strict()
export type SceneSpot = z.infer<typeof SceneSpot>
export const CliSceneShot = z.object({ n: z.int().min(1).optional(), view: SceneSpot.optional() }).strict()
export type CliSceneShot = z.infer<typeof CliSceneShot>
export const CliSceneShotResult = z.object({
  n: z.number(),
  /** 화면(base64 PNG). */
  png: z.string(),
  /** 장면이 낸 오류. */
  error: z.string().nullable(),
  /** 첫 화면이 나왔는가. */
  ready: z.boolean(),
  fps: z.number().nullable(),
})
export type CliSceneShotResult = z.infer<typeof CliSceneShotResult>
