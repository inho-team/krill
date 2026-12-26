import type { Scene, SceneSnapshot, ServerMessage } from '@pitter/protocol'
import type { PitterClient } from './client.js'

// A fake scene draws only colors and positions, without 3D. The real kit comes from the server.
const KIT = `export async function startScene(p, main, say) {
  document.body.style.cssText = 'background:linear-gradient(#3b3a68,#e08a5a);color:#fff;font:600 18px sans-serif;display:grid;place-items:center'
  document.body.textContent = p.settings.title
  addEventListener('keydown', (e) => e.key === 'Escape' && say({ kind: 'leave' }))
  requestAnimationFrame(() => { say({ kind: 'ready' }); setInterval(() => say({ kind: 'stats', fps: 60, view: { x: 0, y: 2, z: 0, yaw: 0, pitch: 0, drone: false } }), 500) })
}`

export function mockScenes(emit: (m: ServerMessage) => void, now = Date.now()) {
  const version = (n: number, title: string, ago: number) => ({
    n,
    hash: String(n),
    title,
    files: 2,
    bytes: 2_400,
    at: now - ago,
  })
  let scenes: Scene[] = [
    {
      name: 'pangyo-snow',
      versions: [version(1, 'Pangyo, snowy dusk', 7_200_000), version(2, 'Pangyo, snowy dusk', 600_000)],
      createdAt: now - 7_200_000,
    },
    { name: 'desk-lamp', versions: [version(1, 'Desk lamp model', 86_400_000)], createdAt: now - 86_400_000 },
  ]
  const snap = (): SceneSnapshot => ({ available: true, scenes })
  const client: PitterClient['scenes'] = {
    kit: async () => KIT,
    load: async (name, n) => ({
      n,
      settings: { title: scenes.find((s) => s.name === name)?.versions.find((v) => v.n === n)?.title ?? name },
      place: null,
      files: {},
      credits: [],
    }),
    remove: async (name) => {
      scenes = scenes.filter((s) => s.name !== name)
      emit({ v: 1, type: 'scenes.changed', ...snap() })
      return snap()
    },
  }
  return { client, hello: () => emit({ v: 1, type: 'scenes.changed', ...snap() }) }
}
