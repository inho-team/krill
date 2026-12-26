import type { BrowserMark, BrowserPickStep, PickedElement, PickKey } from '@pitter/protocol'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Cdp } from './cdp.js'
import { ActionError } from './errors.js'
import { Frames } from './frames.js'

export type Rect = { x: number; y: number; width: number; height: number }
/** The picked element. rect is in viewport coordinates of the top page (CSS px), and secret means that a secret value shows as text there. */
export type Picked = Pick<
  PickedElement,
  'url' | 'selector' | 'html' | 'cut' | 'styles' | 'label' | 'ref' | 'box' | 'more' | 'key'
> & {
  rect?: Rect
  secret: boolean
}

/** Where the user pressed to pick, in viewport coordinates of the top page (CSS px). With key, it was picked with that key instead of a press. */
export type Press = { x: number; y: number; shift?: boolean; key?: PickKey }
/** Reports the user's presses during picking instead of sending them to the page. */
export type Mouse = { onPress(listener: (at: Press) => void): void }

const WORLD = 'krill'
const HTML_MAX = 4000
/** How long to wait for a frozen page to turn off inspection. After that, detach as is, and the command runs once the page recovers. */
const OFF_MS = 1000
const color = (r: number, g: number, b: number, a: number) => ({ r, g, b, a })
const HIGHLIGHT = {
  showInfo: true,
  contentColor: color(111, 168, 220, 0.45),
  paddingColor: color(147, 196, 125, 0.4),
  borderColor: color(255, 229, 153, 0.5),
  marginColor: color(246, 178, 107, 0.4),
}
const STYLES = [
  'display',
  'position',
  'width',
  'height',
  'margin',
  'padding',
  'gap',
  'flex-direction',
  'justify-content',
  'align-items',
  'grid-template-columns',
  'color',
  'background-color',
  'background-image',
  'border',
  'border-radius',
  'box-shadow',
  'font-family',
  'font-size',
  'font-weight',
  'line-height',
  'letter-spacing',
  'text-align',
  'opacity',
  'z-index',
  'overflow',
]

/**
 * Takes the picked element as `this` and collects what to send. It runs in another world, so it is written as text (same as in-page).
 * The copy goes into a document without a screen, so that images of the copy are not fetched again and the page's code does not run.
 */
const COLLECT = `function () {
  const el = this.nodeType === 1 ? this : this.parentElement
  if (!el) return null
  // A field switched to show its value cannot be told by type, so check its name and label too.
  const SECRET = /passw|passcode|passphrase|pwd|secret|one-time-code|(^|[^a-z])(otp|pin)([^a-z]|$)|cvc|cvv|card.?num|비밀 ?번호|암호|인증 ?(번호|코드)|카드 ?번호/i
  const secretField = (i) =>
    i.type === 'password' ||
    /cc-/i.test(i.autocomplete || '') ||
    [
      i.autocomplete,
      i.name,
      i.id,
      i.placeholder,
      i.title,
      i.getAttribute('aria-label'),
      ...[...(i.labels || [])].map((l) => l.textContent),
    ].some((v) => SECRET.test(v || ''))
  const copy = document.implementation.createHTMLDocument('').importNode(el, true)
  // The copy has no outer labels, so check on the original whether it is a secret field.
  const from = [el, ...el.querySelectorAll('*')]
  for (const [n, e] of [copy, ...copy.querySelectorAll('*')].entries()) {
    if (/^(SCRIPT|STYLE)$/.test(e.tagName)) e.textContent = ''
    if (e.tagName === 'INPUT' && (e.type === 'hidden' || secretField(from[n]))) e.removeAttribute('value')
    for (const a of [...e.attributes]) {
      if (a.value.length > 300) e.setAttribute(a.name, a.value.slice(0, 100) + '…')
    }
  }
  const html = copy.outerHTML
  const step = (e) => {
    const root = e.getRootNode()
    if (e.id && root.querySelectorAll('#' + CSS.escape(e.id)).length === 1) return '#' + CSS.escape(e.id)
    const name = e.localName + [...e.classList].slice(0, 2).map((c) => '.' + CSS.escape(c)).join('')
    const same = e.parentElement ? [...e.parentElement.children].filter((x) => x.localName === e.localName) : []
    return same.length > 1 ? name + ':nth-of-type(' + (same.indexOf(e) + 1) + ')' : name
  }
  const path = []
  let at = el, host = false
  while (at && path.length < 12) {
    const s = step(at)
    path.unshift(host ? s + ' (shadow)' : s)
    host = false
    const root = at.getRootNode()
    if (s[0] === '#') {
      at = root instanceof ShadowRoot ? root.host : null
      host = true
    } else if (at.parentElement) at = at.parentElement
    else {
      at = root instanceof ShadowRoot ? root.host : null
      host = true
    }
  }
  const computed = getComputedStyle(el)
  const styles = {}
  for (const name of ${JSON.stringify(STYLES)}) {
    const v = computed.getPropertyValue(name)
    if (v && !/^(none|normal|auto|static|start|visible|0px|rgba\\(0, 0, 0, 0\\)|0px none .*)$/.test(v)) styles[name] = v.slice(0, 200)
  }
  // A password field switched to show its value would appear as text in the image.
  const box = el.getBoundingClientRect()
  const shown = (root) => [...root.querySelectorAll('*')].some((e) => {
    if (e.shadowRoot && shown(e.shadowRoot)) return true
    if (e.tagName !== 'INPUT' || e.type === 'password' || !e.value || !secretField(e)) return false
    const r = e.getBoundingClientRect()
    return r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top
  })
  const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 60)
  return {
    url: location.href,
    label: text ? el.localName + ' ' + text : el.localName,
    selector: path.join(' > '),
    html: html.slice(0, ${HTML_MAX}),
    ...(html.length > ${HTML_MAX} ? { cut: true } : {}),
    styles,
    secret: shown(document),
  }
}`

/** On abort, ends with undefined without waiting for the reply. A frozen page does not answer CDP commands. */
async function unlessAborted<T>(signal: AbortSignal, work: Promise<T>): Promise<T | undefined> {
  let stop = () => {}
  const aborted = new Promise<undefined>((r) => (stop = () => r(undefined)))
  signal.addEventListener('abort', stop)
  if (signal.aborted) stop()
  try {
    return await Promise.race([work, aborted])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

/**
 * Lets the user pick one element on the page. undefined on Esc or abort.
 * It uses Chromium's element inspection, so no code is put into the page and the press does not reach it either.
 * But inspection picks the element it saw when the mouse moved, so a press without a move is missed and passed to the page.
 * macOS sometimes sends no moves to a page that was detached and put back, so with mouse, block the press and send the move first ourselves.
 */
export async function pickElement(
  cdp: Cdp,
  frames: Frames,
  signal: AbortSignal,
  mouse?: Mouse,
): Promise<Picked | undefined> {
  const on = async (sessionId: string | undefined) => {
    for (const m of ['DOM.enable', 'Overlay.enable']) await cdp.send(m, {}, sessionId)
    if (!signal.aborted)
      await cdp.send('Overlay.setInspectMode', { mode: 'searchForNode', highlightConfig: HIGHLIGHT }, sessionId)
  }
  const off = async (sessionId: string | undefined) => {
    await cdp.send('Overlay.setInspectMode', { mode: 'none', highlightConfig: {} }, sessionId)
    // The last highlight may stay after inspect mode ends, so clear it in each frame ourselves.
    await cdp.send('Overlay.hideHighlight', {}, sessionId).catch(() => {})
    await cdp.send('Overlay.disable', {}, sessionId)
  }
  let finish!: (at?: { node: number; sessionId: string | undefined }) => void
  const picked = new Promise<{ node: number; sessionId: string | undefined } | undefined>((r) => (finish = r))
  const stop = () => finish()
  let armed = false
  let how: Pick<Picked, 'more' | 'key'> = {}
  const press = async ({ x, y, shift, key }: Press) => {
    how = { ...(shift ? { more: true } : {}), ...(key ? { key } : {}) }
    if (armed) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    // If inspection was turned off meanwhile, the press would go to the page.
    if (armed) await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  }
  const unlisten = cdp.on((method, p, sessionId) => {
    if (method === 'Overlay.inspectNodeRequested') finish({ node: p.backendNodeId, sessionId: sessionId || undefined })
    else if (method === 'Overlay.inspectModeCanceled') finish()
    // Allow picking in iframes that appear during picking too.
    else if (method === 'Target.attachedToTarget') void on(p.sessionId).catch(() => {})
  })
  signal.addEventListener('abort', stop)
  let at
  try {
    if (signal.aborted) return undefined
    const ready = Promise.all(
      frames.sessions().map((s) =>
        on(s).catch((e: unknown) => {
          // Skip iframes that disappeared meanwhile.
          if (s === undefined) throw e
        }),
      ),
    )
    await unlessAborted(signal, ready)
    armed = true
    // Listen only after inspection is on. An earlier press position is also delivered at this point.
    mouse?.onPress((p) => void press(p).catch(() => {}))
    at = await picked
  } finally {
    armed = false
    unlisten()
    signal.removeEventListener('abort', stop)
    await Promise.race([Promise.allSettled(frames.sessions().map(off)), sleep(OFF_MS)])
  }
  if (!at || signal.aborted) return undefined
  const got = await unlessAborted(signal, read(cdp, frames, at))
  return got && { ...got, ...how }
}

/** The largest width a scroll bar can take (it gets wider in CSS pixels when the site is zoomed out). */
const BAR = 64
/**
 * The size of the page shown on screen. getLayoutMetrics leaves out the scroll bars, but the window and the phone draw them too.
 * When emulating a phone size, innerWidth may be the zoomed-out width, so add the difference only when it is about the size of a bar.
 */
export async function viewSize(cdp: Cdp, frames: Frames): Promise<{ width: number; height: number }> {
  const { clientWidth, clientHeight } = (await cdp.send('Page.getLayoutMetrics')).cssLayoutViewport
  const [w, h] = await innerSize(cdp, frames).catch(() => [])
  const full = (all: unknown, client: number) =>
    typeof all === 'number' && all > client && all - client <= BAR ? all : client
  return { width: full(w, clientWidth), height: full(h, clientHeight) }
}

/** Reads in a world that does not mix with the page's code. */
async function innerSize(cdp: Cdp, frames: Frames): Promise<unknown[]> {
  const [top] = await frames.list(undefined)
  if (!top) return []
  const contextId = await world(cdp, top.id, undefined)
  const { result } = await cdp.send('Runtime.callFunctionOn', {
    functionDeclaration: 'function () { return [innerWidth, innerHeight] }',
    executionContextId: contextId,
    returnByValue: true,
  })
  return Array.isArray(result?.value) ? result.value : []
}

export async function read(cdp: Cdp, frames: Frames, at: At): Promise<Picked> {
  const { frame, info } = await collect(cdp, frames, at)
  const rect = await rectOf(cdp, frames, at).catch(() => undefined)
  const view = rect && (await viewSize(cdp, frames))
  return {
    ...info,
    ref: `${frame}:${at.node}`,
    ...(rect ? { rect } : {}),
    ...(rect && view?.width && view.height
      ? {
          box: {
            x: rect.x / view.width,
            y: rect.y / view.height,
            width: rect.width / view.width,
            height: rect.height / view.height,
          },
        }
      : {}),
  }
}

/** Elements outside, inside, before and after that can be picked. Inside, before and after prefer the ones that have a box. */
const STEP = `function (to) {
  const ok = (e) => e && !/^(HTML|BODY|HEAD|SCRIPT|STYLE|NOSCRIPT|TEMPLATE|LINK|META)$/i.test(e.tagName)
  const root = this.getRootNode()
  if (to === 'parent') {
    const up = this.parentElement || (root instanceof ShadowRoot ? root.host : null)
    return ok(up) ? up : null
  }
  const beside = () => {
    const out = []
    const side = to === 'previous' ? 'previousElementSibling' : 'nextElementSibling'
    for (let e = this[side]; e; e = e[side]) out.push(e)
    return out
  }
  const inside = () => [...(this.shadowRoot ? this.shadowRoot.children : []), ...this.children]
  const all = (to === 'child' ? inside() : beside()).filter(ok)
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 || r.height > 0 }
  return all.find(seen) || all[0] || null
}`

/** Reads the element outside, inside, before or after the picked one. undefined if there is nowhere to go or the element is gone. */
export async function stepElement(cdp: Cdp, frames: Frames, step: BrowserPickStep): Promise<Picked | undefined> {
  const at = await locate(frames, step.from)
  if (!at) return undefined
  await cdp.send('DOM.enable', {}, at.sessionId)
  const context = await world(cdp, at.frame, at.sessionId)
  const objectId = await resolve(cdp, at, context)
  if (!objectId) return undefined
  const next = await cdp.send(
    'Runtime.callFunctionOn',
    { functionDeclaration: STEP, objectId, arguments: [{ value: step.to }] },
    at.sessionId,
  )
  if (!next.result?.objectId) return undefined
  const { node } = await cdp.send('DOM.describeNode', { objectId: next.result.objectId }, at.sessionId)
  return read(cdp, frames, { node: node.backendNodeId, sessionId: at.sessionId })
}

/**
 * Puts numbers on elements and follows them on scroll and resize. Each call removes the previous numbers.
 * Runs in a world that does not mix with the page's code, and draws the numbers inside a closed shadow root. The previous ones may
 * be in a world made by another connection, so they are ended with a signal on the document.
 */
const MARKS = `function (marks, ...found) {
  const OFF = 'pitter-marks-off'
  document.dispatchEvent(new Event(OFF))
  const search = (selector) => {
    try {
      const all = document.querySelectorAll(selector)
      return all.length === 1 ? all[0] : undefined
    } catch {
      return undefined
    }
  }
  const all = marks.map((m, i) => ({ ...m, el: found[i] || search(m.selector) })).filter((m) => m.el)
  if (!all.length) return 0
  const host = document.createElement('div')
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none;overflow:hidden;contain:strict'
  const shadow = host.attachShadow({ mode: 'closed' })
  const make = (css, parent) => {
    const e = document.createElement('div')
    e.style.cssText = css
    parent.append(e)
    return e
  }
  const PIN = 'position:absolute;left:0;top:0;box-sizing:border-box;min-width:22px;height:22px;padding:0 5px;display:flex;align-items:center;justify-content:center;border-radius:11px;border:1px solid rgba(255,255,255,.95);background:#2563eb;color:#fff;font:600 11px/1 -apple-system,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,.25)'
  const BOX = 'position:absolute;left:0;top:0;box-sizing:border-box;border:2px solid #2563eb;border-radius:4px;background:rgba(37,99,235,.12)'
  for (const m of all) {
    if (m.outline) m.box = make(BOX, shadow)
    m.pin = make(PIN, shadow)
    m.pin.textContent = m.label
  }
  document.documentElement.append(host)
  // Do not show a number on an element that is outside an ancestor that clips overflow.
  const seen = (el, r) => {
    let [l, t, right, b] = [Math.max(0, r.left), Math.max(0, r.top), Math.min(innerWidth, r.right), Math.min(innerHeight, r.bottom)]
    let fixed = getComputedStyle(el).position === 'fixed'
    for (let p = el.parentElement; p && p !== document.body && !fixed; p = p.parentElement) {
      const s = getComputedStyle(p)
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
        const c = p.getBoundingClientRect()
        ;[l, t, right, b] = [Math.max(l, c.left), Math.max(t, c.top), Math.min(right, c.right), Math.min(b, c.bottom)]
      }
      fixed = s.position === 'fixed'
    }
    return right > l && b > t
  }
  const place = () => {
    const at = all.map((m) => {
      const r = m.el.isConnected ? m.el.getBoundingClientRect() : undefined
      return r && (r.width || r.height) && seen(m.el, r) ? r : undefined
    })
    all.forEach((m, i) => {
      const r = at[i]
      for (const e of [m.pin, m.box]) if (e) e.style.visibility = r ? 'visible' : 'hidden'
      if (!r) return
      if (m.box) {
        m.box.style.transform = 'translate(' + r.left + 'px,' + r.top + 'px)'
        m.box.style.width = r.width + 'px'
        m.box.style.height = r.height + 'px'
      }
      const x = Math.min(innerWidth - 24, Math.max(0, m.outline ? r.left - 8 : r.left + r.width / 2 - 11))
      const y = Math.min(innerHeight - 24, Math.max(0, m.outline ? r.top - 11 : r.bottom - 11))
      m.pin.style.transform = 'translate(' + x + 'px,' + y + 'px)'
    })
  }
  let frame = 0
  const later = () => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; place() })
  }
  const watch = new ResizeObserver(later)
  for (const m of all) watch.observe(m.el)
  watch.observe(document.documentElement)
  addEventListener('scroll', later, true)
  addEventListener('resize', later)
  // Also soon follow moves caused by something other than resize and scroll.
  const timer = setInterval(later, 500)
  document.addEventListener(OFF, () => {
    clearInterval(timer)
    cancelAnimationFrame(frame)
    watch.disconnect()
    removeEventListener('scroll', later, true)
    removeEventListener('resize', later)
    host.remove()
  }, { once: true })
  place()
  return all.length
}`

/** Replaces the numbers on this page with marks. Skips elements that are not found. */
export async function markElements(cdp: Cdp, frames: Frames, marks: BrowserMark[]): Promise<void> {
  const where = await Promise.all(marks.map((m) => (m.ref ? locate(frames, m.ref) : undefined)))
  for (const sessionId of frames.sessions()) {
    try {
      const list = await frames.list(sessionId)
      for (const [i, f] of list.entries()) {
        const top = sessionId === undefined && i === 0
        // If it is unknown which frame it belongs to, look in the top document.
        const mine = marks.flatMap((m, k) =>
          (where[k]?.frame ?? (top ? f.id : '')) === f.id ? [{ m, at: where[k] }] : [],
        )
        const context = await world(cdp, f.id, sessionId)
        const ids = await Promise.all(mine.map(({ at }) => (at ? resolve(cdp, at, context) : undefined)))
        await cdp.send(
          'Runtime.callFunctionOn',
          {
            functionDeclaration: MARKS,
            executionContextId: context,
            arguments: [{ value: mine.map(({ m }) => m) }, ...ids.map((objectId) => (objectId ? { objectId } : {}))],
          },
          sessionId,
        )
      }
    } catch (e) {
      // Skip iframes that disappeared meanwhile.
      if (sessionId === undefined) throw e
    }
  }
}

/** Attaches to the user's own tab for a moment to work. Looks only at the frames, like pickOnce. */
export async function withFrames<T>(cdp: Cdp, work: (frames: Frames) => Promise<T>): Promise<T> {
  const frames = new Frames(cdp, async () => {})
  try {
    await frames.start()
    return await work(frames)
  } finally {
    frames.dispose()
  }
}

/** Picks in the user's own tab. Attaches to frames only while picking, and does not touch the page's dialogs or worlds. */
export async function pickOnce(cdp: Cdp, signal: AbortSignal, mouse?: Mouse): Promise<Picked | undefined> {
  const frames = new Frames(cdp, async () => {})
  try {
    await unlessAborted(signal, frames.start())
    return await pickElement(cdp, frames, signal, mouse)
  } finally {
    frames.dispose()
  }
}

type At = { node: number; sessionId: string | undefined }

/** Where ref (`frame:element`) is. undefined if that frame is gone. */
async function locate(frames: Frames, ref: string): Promise<(At & { frame: string }) | undefined> {
  const cut = ref.lastIndexOf(':')
  const frame = ref.slice(0, cut)
  for (const sessionId of frames.sessions()) {
    const list = await frames.list(sessionId).catch(() => [])
    if (list.some((f) => f.id === frame)) return { node: Number(ref.slice(cut + 1)), sessionId, frame }
  }
  return undefined
}

const world = async (cdp: Cdp, frameId: string, sessionId: string | undefined): Promise<number> =>
  (await cdp.send('Page.createIsolatedWorld', { frameId, worldName: WORLD }, sessionId)).executionContextId

const resolve = async (cdp: Cdp, at: At, executionContextId: number): Promise<string | undefined> =>
  (
    await cdp
      .send('DOM.resolveNode', { backendNodeId: at.node, executionContextId }, at.sessionId)
      .catch(() => undefined)
  )?.object?.objectId

/** CDP does not say which frame an element belongs to, so ask each frame of that session. */
async function collect(
  cdp: Cdp,
  frames: Frames,
  at: At,
): Promise<{ frame: string; info: Omit<Picked, 'rect' | 'box' | 'ref'> }> {
  for (const f of await frames.list(at.sessionId)) {
    const objectId = await resolve(cdp, at, await world(cdp, f.id, at.sessionId))
    if (!objectId) continue
    const r = await cdp.send(
      'Runtime.callFunctionOn',
      { functionDeclaration: COLLECT, objectId, returnByValue: true },
      at.sessionId,
    )
    if (r.result?.value && !r.exceptionDetails) return { frame: f.id, info: r.result.value }
  }
  throw new ActionError('stale_ref', 'Could not read the picked element')
}

/** Converts the element's box to coordinates of the top page. Fails for an element without a box. */
async function rectOf(cdp: Cdp, frames: Frames, at: At): Promise<Rect> {
  const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: at.node }, at.sessionId)
  const b: number[] = model.border
  const xs = [b[0]!, b[2]!, b[4]!, b[6]!]
  const ys = [b[1]!, b[3]!, b[5]!, b[7]!]
  let x = Math.min(...xs)
  let y = Math.min(...ys)
  const [width, height] = [Math.max(...xs) - x, Math.max(...ys) - y]
  for (let s = at.sessionId; s !== undefined;) {
    const parent = frames.parent(s)
    const [top] = await frames.list(s)
    const owner = await cdp.send('DOM.getFrameOwner', { frameId: top!.id }, parent)
    const box = await cdp.send('DOM.getBoxModel', { backendNodeId: owner.backendNodeId }, parent)
    x += box.model.content[0]
    y += box.model.content[1]
    s = parent
  }
  return { x, y, width, height }
}
