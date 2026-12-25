// 3D 탭과 서버가 함께 쓰는 틀 문서와 메시지. 여기서는 three를 불러오지 않는다.
import type { ScenePayload, View } from './types.js'

export { emptyPlace } from './types.js'
export type { PlaceData, ScenePayload, SceneSettings, View } from './types.js'

/**
 * 장면 문서의 정책. 외부 주소를 하나도 열지 않는다. 필요한 것은 부모가 모두 넘긴다.
 * blob:은 틀이 스스로 만든 파일만 가리킨다.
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

/** 틀 → 부모. 장면의 코드도 꾸며 보낼 수 있으므로 화면에 글로만 보인다. */
export type SceneFrameMessage =
  /** 문서가 떴다. 부모가 장면을 넘긴다. */
  | { kind: 'loaded' }
  | { kind: 'ready' }
  | { kind: 'error'; message: string }
  | { kind: 'stats'; fps: number; view: View }
  /** 사용자가 Esc를 눌러 조작을 돌려준다. */
  | { kind: 'leave' }
/** 부모 → 틀 */
export type SceneHostMessage =
  | { kind: 'start'; payload: ScenePayload }
  | { kind: 'active'; on: boolean }
  | { kind: 'home' }
  /** 앞 판에서 보던 자리로 옮긴다. */
  | { kind: 'view'; view: View }

/** 서버가 판마다 주는 것. 키트와 보는 자리는 부모가 더한다. */
export type SceneSource = Pick<ScenePayload, 'settings' | 'place' | 'files' | 'credits'> & { n: number }

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function readView(v: unknown): View | undefined {
  const o = v as Partial<View> | null
  return typeof o === 'object' && o && num(o.x) && num(o.y) && num(o.z) && num(o.yaw) && num(o.pitch)
    ? { x: o.x, y: o.y, z: o.z, yaw: o.yaw, pitch: o.pitch, drone: o.drone === true }
    : undefined
}

/** 틀에서 온 메시지를 읽는다. 모르는 모양이면 undefined. */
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

// 틀이 처음 실행하는 코드. 키트와 장면의 파일을 blob 주소로 만들고 이름을 이어 준다.
const BOOT = `
const say = (m) => parent !== window && parent.postMessage({ pitterScene: m }, '*');
const fail = (e) => { const message = String(e && e.message || e || '알 수 없는 오류'); (window.__sceneErrors ||= []).push(message);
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

/** 장면 문서. payload를 주면 문서가 스스로 시작하고(찍기), 없으면 부모의 메시지를 기다린다. */
export function sceneDocument(payload?: ScenePayload): string {
  // JSON 안의 `<`를 바꿔 script가 일찍 닫히지 않게 한다.
  const own = payload
    ? `<script type="application/json" id="payload">${JSON.stringify(payload).replaceAll('<', '\\u003c')}</script>`
    : ''
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${SCENE_CSP}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>3D</title><style>html,body{margin:0;height:100%;overflow:hidden;background:#2b2436}</style></head><body>${own}<script type="module">${BOOT}</script></body></html>`
}
