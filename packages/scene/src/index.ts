// The frame document and messages shared by the 3D tab and the server. Does not load three here.
import type { ScenePayload, View } from './types.js'

export { emptyPlace } from './types.js'
export type { PlaceData, ScenePayload, SceneSettings, View } from './types.js'

/**
 * Policy of the scene document. Opens no external address at all. The parent hands over everything needed.
 * blob: points only to files that the frame made itself.
 */
export const SCENE_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' blob:",
  "style-src 'unsafe-inline'",
  'img-src blob: data:',
  'media-src blob:',
  'connect-src blob:',
  "form-action 'none'",
  "base-uri 'none'",
].join('; ')

/** Frame → parent. The scene's code can forge these too, so they are only shown on screen as text. */
export type SceneFrameMessage =
  /** The document is up. The parent hands over the scene. */
  | { kind: 'loaded' }
  | { kind: 'ready' }
  | { kind: 'error'; message: string }
  | { kind: 'stats'; fps: number; view: View }
  /** The user pressed Esc to give back control. */
  | { kind: 'leave' }
/** Parent → frame */
export type SceneHostMessage =
  | { kind: 'start'; payload: ScenePayload }
  | { kind: 'active'; on: boolean }
  | { kind: 'home' }
  /** Moves to the view from the previous version. */
  | { kind: 'view'; view: View }

/** What the server gives for each version. The parent adds the kit and the view. */
export type SceneSource = Pick<ScenePayload, 'settings' | 'place' | 'files' | 'credits'> & { n: number }

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function readView(v: unknown): View | undefined {
  const o = v as Partial<View> | null
  return typeof o === 'object' && o && num(o.x) && num(o.y) && num(o.z) && num(o.yaw) && num(o.pitch)
    ? { x: o.x, y: o.y, z: o.z, yaw: o.yaw, pitch: o.pitch, drone: o.drone === true }
    : undefined
}

/** Reads a message from the frame. undefined for an unknown shape. */
export function readFrameMessage(data: unknown): SceneFrameMessage | undefined {
  const m = (data as { pitterScene?: unknown } | null)?.pitterScene as Record<string, unknown> | undefined
  if (typeof m !== 'object' || !m) return undefined
  if (m.kind === 'loaded' || m.kind === 'ready' || m.kind === 'leave') return { kind: m.kind }
  if (m.kind === 'error')
    return { kind: 'error', message: typeof m.message === 'string' ? m.message.slice(0, 500) : '' }
  const view = readView(m.view)
  if (m.kind === 'stats' && num(m.fps) && view) return { kind: 'stats', fps: m.fps, view }
  return undefined
}

// The first code the frame runs. Turns the kit and the scene's files into blob addresses and maps their names.
const BOOT = `
const say = (m) => parent !== window && parent.postMessage({ pitterScene: m }, '*');
const fail = (e) => { const message = String(e && e.message || e || 'Unknown error'); (window.__sceneErrors ||= []).push(message);
  document.documentElement.dataset.scene = 'error'; document.documentElement.dataset.error = message.slice(0, 500); say({ kind: 'error', message }) };
addEventListener('error', (e) => fail(e.error || e.message));
addEventListener('unhandledrejection', (e) => fail(e.reason));
let started = false;
const start = async (payload) => {
  if (started) return; started = true;
  const url = (text) => URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
  const kit = url(payload.kit), imports = { three: kit, '@pitter/scene': kit };
  for (const [path, data] of Object.entries(payload.files)) if (/\\.js$/.test(path))
    imports['scene/' + path] = url(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
  const map = document.createElement('script'); map.type = 'importmap'; map.textContent = JSON.stringify({ imports }); document.head.append(map);
  try { const { startScene } = await import('@pitter/scene');
    const main = payload.files['main.js'] === undefined ? undefined : (await import('scene/main.js')).default;
    await startScene(payload, main, say) } catch (e) { fail(e) }
};
const own = document.getElementById('payload');
if (own) start(JSON.parse(own.textContent));
else { addEventListener('message', (e) => { if (e.source === parent && e.data?.pitterScene?.kind === 'start') start(e.data.pitterScene.payload) }); say({ kind: 'loaded' }) }
`

/** The scene document. With payload, the document starts by itself (capture). Without it, it waits for the parent's message. */
export function sceneDocument(payload?: ScenePayload): string {
  // Replace `<` inside the JSON so that the script is not closed early.
  const own = payload
    ? `<script type="application/json" id="payload">${JSON.stringify(payload).replaceAll('<', '\\u003c')}</script>`
    : ''
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${SCENE_CSP}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>3D</title><style>html,body{margin:0;height:100%;overflow:hidden;background:#2b2436}</style></head><body>${own}<script type="module">${BOOT}</script></body></html>`
}
