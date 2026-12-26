// Reads a page as text and presses by element number with only standard CDP.
import { sleep } from './harness.mjs'

const INTERACTIVE = new Set(
  'button link textbox searchbox combobox listbox checkbox radio switch slider spinbutton menuitem tab option'.split(' '),
)
const stale = (why) => Object.assign(new Error(`The page changed. Read it again: ${why}`), { code: 'stale_ref' })
const children = new WeakMap()

/** Attaches to iframes in other processes. Session id → parent session id. */
export async function attachFrames(page) {
  const sessions = new Map()
  children.set(page, sessions)
  const auto = { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }
  page.view.webContents.debugger.on('message', (_e, method, p, parent) => {
    if (method === 'Target.detachedFromTarget') sessions.delete(p.sessionId)
    if (method !== 'Target.attachedToTarget' || p.targetInfo.type !== 'iframe') return
    sessions.set(p.sessionId, parent || undefined)
    page.cdp('Target.setAutoAttach', auto, p.sessionId).catch(() => {})
  })
  await page.cdp('Target.setAutoAttach', auto)
}

const flat = (t) => [t.frame, ...(t.childFrames ?? []).flatMap(flat)]
async function frames(page, sessionId) {
  const { frameTree } = await page.cdp('Page.getFrameTree', {}, sessionId)
  return flat(frameTree)
}

export async function snapshot(page) {
  const refs = new Map()
  const lines = []
  for (const sessionId of [undefined, ...children.get(page).keys()]) {
    for (const frame of await frames(page, sessionId)) {
      const { nodes } = await page.cdp('Accessibility.getFullAXTree', { frameId: frame.id }, sessionId)
      const byId = new Map(nodes.map((n) => [n.nodeId, n]))
      lines.push(`frame ${new URL(frame.url).pathname}`)
      const walk = (node, depth) => {
        const role = node.role?.value ?? ''
        const name = (node.name?.value ?? '').trim()
        let next = depth
        const skip = node.ignored || role === 'InlineTextBox' || (['generic', 'none'].includes(role) && !name)
        if (!skip && (name || INTERACTIVE.has(role))) {
          let mark = ''
          if (INTERACTIVE.has(role) && node.backendDOMNodeId) {
            const n = refs.size + 1
            refs.set(n, { sessionId, frameId: frame.id, loaderId: frame.loaderId, backendNodeId: node.backendDOMNodeId, role, name })
            mark = ` [ref=${n}]`
          }
          lines.push(`${'  '.repeat(depth)}${role} ${JSON.stringify(name)}${mark}`)
          next += 1
        }
        for (const id of node.childIds ?? []) if (byId.has(id)) walk(byId.get(id), next)
      }
      const root = nodes.find((n) => !n.parentId)
      if (root) walk(root, 1)
    }
  }
  return { text: lines.join('\n'), refs }
}

async function center(page, ref) {
  let quads
  try {
    ;({ quads } = await page.cdp('DOM.getContentQuads', { backendNodeId: ref.backendNodeId }, ref.sessionId))
  } catch (e) {
    throw stale(e.message)
  }
  const q = quads[0]
  if (!q) throw new Error('element not visible on screen')
  let x = (q[0] + q[2] + q[4] + q[6]) / 4
  let y = (q[1] + q[3] + q[5] + q[7]) / 4
  // Moves coordinates of iframes in other processes to the topmost page.
  for (let s = ref.sessionId; s; ) {
    const parent = children.get(page).get(s)
    const [rootFrame] = await frames(page, s)
    const owner = await page.cdp('DOM.getFrameOwner', { frameId: rootFrame.id }, parent)
    const { model } = await page.cdp('DOM.getBoxModel', { backendNodeId: owner.backendNodeId }, parent)
    x += model.content[0]
    y += model.content[1]
    s = parent
  }
  return { x, y }
}

export async function clickRef(page, ref) {
  if (ref.sessionId && !children.get(page).has(ref.sessionId)) throw stale('the iframe is gone')
  const current = (await frames(page, ref.sessionId)).find((f) => f.id === ref.frameId)
  if (current?.loaderId !== ref.loaderId) throw stale('the document changed')
  try {
    await page.cdp('DOM.scrollIntoViewIfNeeded', { backendNodeId: ref.backendNodeId }, ref.sessionId)
  } catch (e) {
    throw stale(e.message)
  }
  // Presses once scrolling has stopped and the coordinates are the same twice.
  let at = await center(page, ref)
  for (let i = 0; i < 20; i += 1) {
    await sleep(50)
    const now = await center(page, ref)
    const still = now.x === at.x && now.y === at.y
    at = now
    if (still) break
  }
  for (const type of ['mousePressed', 'mouseReleased'])
    await page.cdp('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
}
