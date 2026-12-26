import type { BrowserMark, BrowserPickStep, PickedElement, PickKey } from '@pitter/protocol'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Cdp } from './cdp.js'
import { Frames } from './frames.js'

export type Rect = { x: number; y: number; width: number; height: number }
/** 고른 요소. rect는 맨 위 페이지의 화면 좌표(CSS px), secret은 그 자리에 비밀 값이 글자로 보인다는 뜻이다. */
export type Picked = Pick<
  PickedElement,
  'url' | 'selector' | 'html' | 'cut' | 'styles' | 'label' | 'ref' | 'box' | 'more' | 'key'
> & {
  rect?: Rect
  secret: boolean
}

/** 고르려고 누른 자리. 맨 위 페이지의 화면 좌표(CSS px)다. key가 있으면 누르지 않고 그 키로 골랐다. */
export type Press = { x: number; y: number; shift?: boolean; key?: PickKey }
/** 고르는 동안 사용자의 누름을 페이지에 보내지 않고 알려 주는 것. */
export type Mouse = { onPress(listener: (at: Press) => void): void }

const WORLD = 'krill'
const HTML_MAX = 4000
/** 멈춘 페이지가 검사를 끄기를 기다리는 시간. 지나면 그대로 떼고, 명령은 페이지가 풀린 뒤 실행된다. */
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
 * 고른 요소를 `this`로 받아 보낼 내용을 모은다. 다른 실행 환경에서 돌므로 글로 적는다(in-page와 같다).
 * 복사는 화면 없는 문서에 한다. 그래야 복사본의 그림을 다시 받거나 페이지의 코드가 돌지 않는다.
 */
const COLLECT = `function () {
  const el = this.nodeType === 1 ? this : this.parentElement
  if (!el) return null
  // 값을 보이게 바꾼 칸은 type으로 알 수 없으므로 이름과 라벨까지 본다.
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
  // 복사본에는 바깥 라벨이 없으므로 비밀 칸인지는 원본에서 본다.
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
  // 값을 보이게 바꾼 비밀번호 칸은 그림에 글자로 남는다.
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

/** 중단하면 답을 기다리지 않고 undefined로 끝낸다. 멈춘 페이지는 CDP 명령에 답하지 않는다. */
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
 * 사용자가 페이지에서 요소 하나를 고르게 한다. Esc나 중단이면 undefined.
 * Chromium의 요소 검사를 쓰므로 페이지에 코드를 넣지 않고, 누른 것도 페이지에 가지 않는다.
 * 다만 검사는 마우스가 움직일 때 본 요소를 고르므로, 움직임 없이 누르면 놓치고 페이지에 넘긴다.
 * 떼었다 놓은 페이지에는 macOS가 움직임을 보내지 않는 때가 있어, mouse가 있으면 누름을 막고 움직임부터 직접 보낸다.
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
    // 검사 모드를 종료해도 직전 강조가 남을 수 있어 각 프레임에서 직접 지운다.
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
    // 그사이 검사를 껐으면 누름이 페이지에 간다.
    if (armed) await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  }
  const unlisten = cdp.on((method, p, sessionId) => {
    if (method === 'Overlay.inspectNodeRequested') finish({ node: p.backendNodeId, sessionId: sessionId || undefined })
    else if (method === 'Overlay.inspectModeCanceled') finish()
    // 고르는 중에 생긴 iframe에서도 고를 수 있게 한다.
    else if (method === 'Target.attachedToTarget') void on(p.sessionId).catch(() => {})
  })
  signal.addEventListener('abort', stop)
  let at
  try {
    if (signal.aborted) return undefined
    const ready = Promise.all(
      frames.sessions().map((s) =>
        on(s).catch((e: unknown) => {
          // 그사이 사라진 iframe은 건너뛴다.
          if (s === undefined) throw e
        }),
      ),
    )
    await unlessAborted(signal, ready)
    armed = true
    // 검사를 켠 뒤에만 듣는다. 먼저 누른 위치도 이때 전달받는다.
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

/** 스크롤 막대가 차지할 수 있는 가장 큰 폭(사이트를 축소하면 CSS 픽셀로는 넓어진다). */
const BAR = 64
/**
 * 화면에 보이는 페이지의 크기. getLayoutMetrics는 스크롤 막대를 빼고 알려 주지만, 창과 폰은 막대까지 그린다.
 * 폰 크기를 흉내 낼 때는 innerWidth가 축소한 폭일 수 있어, 차이가 막대만 할 때만 더한다.
 */
export async function viewSize(cdp: Cdp, frames: Frames): Promise<{ width: number; height: number }> {
  const { clientWidth, clientHeight } = (await cdp.send('Page.getLayoutMetrics')).cssLayoutViewport
  const [w, h] = await innerSize(cdp, frames).catch(() => [])
  const full = (all: unknown, client: number) =>
    typeof all === 'number' && all > client && all - client <= BAR ? all : client
  return { width: full(w, clientWidth), height: full(h, clientHeight) }
}

/** 페이지의 코드와 섞이지 않는 환경에서 읽는다. */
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

/** 고를 수 있는 바깥, 안, 앞뒤의 요소. 안과 앞뒤는 상자가 있는 것을 먼저 준다. */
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

/** 고른 요소의 바깥, 안, 앞뒤 요소를 읽는다. 더 갈 곳이 없거나 요소가 없어졌으면 undefined. */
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
 * 요소에 번호를 붙이고, 스크롤하거나 크기가 바뀌면 따라간다. 부를 때마다 앞의 것을 지운다.
 * 페이지의 코드와 섞이지 않는 환경에서 돌고, 번호는 닫힌 shadow root 안에 그린다. 앞의 것은 다른 연결이
 * 만든 환경에 있을 수 있어 문서의 신호로 끝낸다.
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
  // 넘치는 것을 자르는 조상 밖으로 나간 요소에는 번호를 보이지 않는다.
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
  // 크기와 스크롤 말고 다른 이유로 옮겨진 것도 곧 따라간다.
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

/** 이 페이지의 번호를 marks로 바꾼다. 찾지 못한 요소는 건너뛴다. */
export async function markElements(cdp: Cdp, frames: Frames, marks: BrowserMark[]): Promise<void> {
  const where = await Promise.all(marks.map((m) => (m.ref ? locate(frames, m.ref) : undefined)))
  for (const sessionId of frames.sessions()) {
    try {
      const list = await frames.list(sessionId)
      for (const [i, f] of list.entries()) {
        const top = sessionId === undefined && i === 0
        // 어느 프레임의 것인지 모르면 맨 위 문서에서 찾는다.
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
      // 그사이 사라진 iframe은 건너뛴다.
      if (sessionId === undefined) throw e
    }
  }
}

/** 내 탭에 잠깐 붙어 일한다. pickOnce처럼 프레임만 본다. */
export async function withFrames<T>(cdp: Cdp, work: (frames: Frames) => Promise<T>): Promise<T> {
  const frames = new Frames(cdp, async () => {})
  try {
    await frames.start()
    return await work(frames)
  } finally {
    frames.dispose()
  }
}

/** 내 탭에서 고른다. 프레임에는 고르는 동안만 붙고, 페이지의 경고 창이나 실행 환경은 건드리지 않는다. */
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

/** ref(`프레임:요소`)가 있는 자리. 그 프레임이 없어졌으면 undefined. */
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

/** 요소가 어느 프레임의 것인지 CDP가 알려 주지 않으므로, 그 세션의 프레임마다 물어본다. */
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
  throw new Error('고른 요소를 읽지 못했다')
}

/** 요소의 상자를 맨 위 페이지의 좌표로 바꾼다. 상자가 없는 요소면 실패한다. */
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
