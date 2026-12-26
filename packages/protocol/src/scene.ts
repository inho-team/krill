import * as z from 'zod'
import { looksSecret, safeToolPath } from './bot-tool.js'

// 3D scenes (design: pitter-3d-tab). The CLI and the server check the folder with the same rules.

export const SCENE_MANIFEST = 'scene.json'
export const SCENE_MAX_FILES = 64
export const SCENE_MAX_BYTES = 20 * 1024 * 1024
/** Number of versions kept per scene. */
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
    /** Major version number of the kit. */
    kit: z.literal(1),
    name: SceneName,
    title: line(80),
    /** If omitted, it starts from an empty scene. start is [metres east, metres south, viewing direction (north 0, east 90)]. */
    place: z
      .object({
        id: SceneName,
        start: z.union([z.tuple([meters, meters]), z.tuple([meters, meters, degrees])]).optional(),
      })
      .strict()
      .optional(),
    /** 1 is normal and 0 means none. */
    traffic: amount.optional(),
    people: amount.optional(),
    snow: amount.optional(),
    signs: amount.optional(),
    /** Sources of imported models and images. Always shown on the tab. */
    credits: z.array(line(200)).max(20).optional(),
  })
  .strict()
export type SceneManifest = z.infer<typeof SceneManifest>

/** Path → base64 contents. */
export const SceneFiles = z.record(z.string(), z.base64())
export type SceneFiles = z.infer<typeof SceneFiles>

/** The uploaded scene cannot be accepted. The reason is shown to the agent as is. */
export class SceneRefused extends Error {}

/** Number of bytes held by base64 text. */
const sizeOf = (b64: string) => (b64.length / 4) * 3 - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0)
export const sceneBytes = (files: SceneFiles): number => Object.values(files).reduce((n, f) => n + sizeOf(f), 0)

function textOf(path: string, b64: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
  } catch {
    throw new SceneRefused(`Not a UTF-8 text file: ${path}`)
  }
}

/** Checks the rules for a scene folder and returns its manifest. */
export function checkSceneFiles(files: SceneFiles): SceneManifest {
  const paths = Object.keys(files)
  if (paths.length > SCENE_MAX_FILES) throw new SceneRefused(`More than ${SCENE_MAX_FILES} files.`)
  if (sceneBytes(files) > SCENE_MAX_BYTES)
    throw new SceneRefused(`The files add up to more than ${SCENE_MAX_BYTES / 1024 / 1024}MB.`)
  const seen = new Set<string>()
  for (const p of paths) {
    if (!safeToolPath(p)) throw new SceneRefused(`Path not allowed: ${p.slice(0, 80)}`)
    if (!TYPES.test(p))
      throw new SceneRefused(`File type not allowed: ${p}. Only json, js, png, jpg, webp and glb are accepted.`)
    if (seen.has(p.toLowerCase())) throw new SceneRefused(`Paths differ only in case: ${p}`)
    seen.add(p.toLowerCase())
    if (/\.(json|js)$/.test(p) && looksSecret(textOf(p, files[p]!)))
      throw new SceneRefused(`Contains a value that looks like a token or key: ${p}. Remove it and upload again.`)
  }
  const raw = files[SCENE_MANIFEST]
  if (raw === undefined) throw new SceneRefused(`${SCENE_MANIFEST} is missing.`)
  let data: unknown
  try {
    data = JSON.parse(textOf(SCENE_MANIFEST, raw))
  } catch (e) {
    if (e instanceof SceneRefused) throw e
    throw new SceneRefused(`${SCENE_MANIFEST} is not JSON.`)
  }
  const parsed = SceneManifest.safeParse(data)
  if (parsed.success) return parsed.data
  const issue = parsed.error.issues[0]
  const keys = issue?.code === 'unrecognized_keys' ? issue.keys.join(', ') : ''
  throw new SceneRefused(
    keys
      ? `${SCENE_MANIFEST} has unknown fields: ${keys.slice(0, 200)}`
      : `Check ${issue?.path.join('.') || 'the contents'} in ${SCENE_MANIFEST}.`,
  )
}

/** The text to hash. The same contents give the same text regardless of path order. */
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
/** One scene. Versions are listed from the oldest. */
export const Scene = z.object({ name: SceneName, versions: z.array(SceneVersion).min(1), createdAt: z.number() })
export type Scene = z.infer<typeof Scene>

/** With available false, this app has no scene kit. */
export type SceneSnapshot = { available: boolean; scenes: Scene[] }
export type SceneServerMessage = { v: 1; type: 'scenes.changed' } & SceneSnapshot

// CLI routes

export const CliSceneSave = z.object({ files: SceneFiles }).strict()
export const CliSceneSaved = z.object({ scene: Scene, n: z.number(), same: z.boolean() })
export type CliSceneSaved = z.infer<typeof CliSceneSaved>
export const CliSceneSource = z.object({ name: SceneName, n: z.number(), files: SceneFiles })
export type CliSceneSource = z.infer<typeof CliSceneSource>

/** Where to take the picture from. With height, it looks from the air. */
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
  /** The screen (base64 PNG). */
  png: z.string(),
  /** Errors raised by the scene. */
  error: z.string().nullable(),
  /** Whether the first screen appeared. */
  ready: z.boolean(),
  fps: z.number().nullable(),
})
export type CliSceneShotResult = z.infer<typeof CliSceneShotResult>
