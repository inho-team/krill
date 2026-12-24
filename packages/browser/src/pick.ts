import type { PickedElement } from '@pitter/protocol'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Cdp } from './cdp.js'
import { Frames } from './frames.js'

export type Rect = { x: number; y: number; width: number; height: number }
/** 고른 요소. rect는 맨 위 페이지의 화면 좌표(CSS px), secret은 그 자리에 비밀 값이 글자로 보인다는 뜻이다. */
export type Picked = Pick<PickedElement, 'url' | 'selector' | 'html' | 'cut' | 'styles'> & {
  rect?: Rect
  secret: boolean
}

/** 고르는 동안 사용자의 누름을 페이지에 보내지 않고 알려 주는 것. 자리는 맨 위 페이지의 화면 좌표(CSS px)다. */
export type Mouse = { onPress(listener: (at: { x: number; y: number }) => void): void }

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
  return {
    url: location.href,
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
  const press = async ({ x, y }: { x: number; y: number }) => {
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
  return unlessAborted(signal, read(cdp, frames, at))
}

async function read(cdp: Cdp, frames: Frames, at: At): Promise<Picked> {
  const info = await collect(cdp, frames, at)
  const rect = await rectOf(cdp, frames, at).catch(() => undefined)
  return { ...info, ...(rect ? { rect } : {}) }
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

/** 요소가 어느 프레임의 것인지 CDP가 알려 주지 않으므로, 그 세션의 프레임마다 물어본다. */
async function collect(cdp: Cdp, frames: Frames, at: At): Promise<Omit<Picked, 'rect'>> {
  for (const f of await frames.list(at.sessionId)) {
    const { executionContextId } = await cdp.send(
      'Page.createIsolatedWorld',
      { frameId: f.id, worldName: WORLD },
      at.sessionId,
    )
    const found = await cdp
      .send('DOM.resolveNode', { backendNodeId: at.node, executionContextId }, at.sessionId)
      .catch(() => undefined)
    if (!found?.object?.objectId) continue
    const r = await cdp.send(
      'Runtime.callFunctionOn',
      { functionDeclaration: COLLECT, objectId: found.object.objectId, returnByValue: true },
      at.sessionId,
    )
    if (r.result?.value && !r.exceptionDetails) return r.result.value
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
