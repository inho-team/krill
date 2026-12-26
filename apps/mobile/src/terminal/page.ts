/// <reference lib="dom" />
// The terminal that runs in the in-app WebView. scripts/build-terminal.mts bundles it into one file in page.generated.ts.
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { createInputBatcher } from '../../../web/src/terminal/input'
import { composeJamo } from '../../../web/src/terminal/jamo-input'
import { muteReplies } from '../../../web/src/terminal/mute-replies'
import type { FromPage, Look, ToPage } from './bridge'
import { applyLatch, encodeKey, NO_LATCH, usedLatch, type Latch } from './keys'
import { terminalTheme } from './theme'

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(data: string): void }
    /** The app puts the initial look here. */
    pitterLook: Look
    pitter(m: ToPage): void
  }
}

const FONT = '"JetBrains Mono", ui-monospace, Menlo, monospace'
const COPY_LINES = 1000
const post = (m: FromPage) => window.ReactNativeWebView?.postMessage(JSON.stringify(m))
const root = document.getElementById('terminal')!

const styleOf = ({ light, fontSize }: Look) => {
  const theme = terminalTheme(light)
  document.body.style.background = theme.background!
  // The text shown while Hangul is being composed uses this color.
  document.documentElement.style.setProperty('--bg', theme.background!)
  document.documentElement.style.setProperty('--text', theme.foreground!)
  // Terminal programs use colors made for a dark screen. Only text that would blend into the background is made darker or lighter.
  return { theme, fontSize, minimumContrastRatio: light ? 4.5 : 3 }
}

function start() {
  const term = new Terminal({
    ...styleOf(window.pitterLook),
    fontFamily: FONT,
    fontWeightBold: 500,
    // A JetBrains Mono line is 1.32 times the font size, so stretch it a little to match the 1.38 in DESIGN.md.
    lineHeight: 1.05,
    scrollback: 5000,
    // Scrolling is done by dragging a finger, so the bar only shows the position.
    overviewRuler: { width: 4 },
  })
  let answered = false
  let latch: Latch = NO_LATCH
  muteReplies(term, () => answered)
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.open(root)
  fit.fit()

  const batch = createInputBatcher((data) => post({ type: 'input', data }))
  const setLatch = (next: Latch) => {
    if (next === latch) return
    latch = next
    post({ type: 'latch', latch })
  }
  term.onData((typed) => {
    const r = applyLatch(latch, typed)
    setLatch(r.latch)
    batch.push(r.data)
  })
  const jamo = /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? composeJamo(term) : undefined
  /** Sends any Hangul being composed first, then this. */
  const send = (data: string) => {
    jamo?.finish()
    batch.push(data)
    term.scrollToBottom()
  }

  const refit = () => {
    if (root.clientWidth <= 0 || root.clientHeight <= 0) return
    fit.fit()
    post({ type: 'size', cols: term.cols, rows: term.rows })
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  new ResizeObserver(() => {
    clearTimeout(timer)
    timer = setTimeout(refit, 100)
  }).observe(root)
  touchScroll(term)

  window.pitter = (m) => {
    switch (m.type) {
      case 'look':
        Object.assign(term.options, styleOf(m.look))
        return refit()
      case 'snapshot':
        answered = m.answered
        // A Pitter daemon snapshot must be drawn at its original size, or characters overlap.
        if (answered && (m.cols !== term.cols || m.rows !== term.rows)) term.resize(m.cols, m.rows)
        // reset() runs at once while write() is queued, so queue the clear as well.
        return term.write(`\x1bc${m.data}`)
      case 'write':
        return term.write(m.data)
      case 'latch':
        latch = m.latch
        return
      case 'key':
        send(encodeKey(m.key, latch, term.modes.applicationCursorKeysMode))
        return setLatch(latch.ctrl === 'once' || latch.alt === 'once' ? usedLatch(latch) : latch)
      case 'raw':
        return send(m.data)
      case 'paste':
        jamo?.finish()
        return term.paste(m.text)
      case 'blur':
        return term.blur()
      case 'text':
        return post({ type: 'text', text: textOf(term) })
    }
  }
  post({ type: 'ready', cols: term.cols, rows: term.rows })
}

/** Joins lines split by the width and returns the latest text. */
function textOf(term: Terminal): string {
  const b = term.buffer.active
  const lines: string[] = []
  for (let y = Math.max(0, b.length - COPY_LINES); y < b.length; y++) {
    const line = b.getLine(y)!
    const text = line.translateToString(!b.getLine(y + 1)?.isWrapped)
    if (line.isWrapped && lines.length) lines[lines.length - 1] += text
    else lines.push(text)
  }
  return lines.join('\n').trimEnd()
}

/** Dragging a finger shows earlier text. For full-screen programs it is passed on as the wheel. */
function touchScroll(term: Terminal) {
  let last: { x: number; y: number; at: number } | undefined
  let moved = false
  let speed = 0
  let rest = 0
  let frame = 0
  const move = (dy: number, x: number, y: number) => {
    const row = root.clientHeight / term.rows
    rest += dy
    const lines = Math.trunc(rest / row)
    if (!lines) return
    rest -= lines * row
    if (term.buffer.active.type === 'normal' && term.modes.mouseTrackingMode === 'none') return term.scrollLines(lines)
    const target = term.element!.querySelector('.xterm-screen')!
    const init = { deltaY: Math.sign(lines) * row, clientX: x, clientY: y, bubbles: true, cancelable: true }
    for (let i = 0; i < Math.abs(lines); i++) target.dispatchEvent(new WheelEvent('wheel', init))
  }
  root.addEventListener(
    'touchstart',
    (e) => {
      cancelAnimationFrame(frame)
      const p = e.touches[0]!
      last = e.touches.length === 1 ? { x: p.clientX, y: p.clientY, at: e.timeStamp } : undefined
      moved = false
      speed = rest = 0
    },
    { capture: true, passive: true },
  )
  root.addEventListener(
    'touchmove',
    (e) => {
      const p = e.touches[0]!
      if (!last) return
      const dy = last.y - p.clientY
      if (!moved && Math.abs(dy) < 8) return
      moved = true
      e.preventDefault()
      e.stopPropagation()
      speed = 0.6 * speed + (0.4 * dy) / Math.max(1, e.timeStamp - last.at)
      last = { x: p.clientX, y: p.clientY, at: e.timeStamp }
      move(dy, p.clientX, p.clientY)
    },
    { capture: true, passive: false },
  )
  root.addEventListener(
    'touchend',
    (e) => {
      if (!last) return
      if (!moved) return term.focus()
      // Keep the tap after a drag from opening the keyboard.
      e.preventDefault()
      e.stopPropagation()
      const { x, y, at } = last
      // A finger that paused before lifting does not keep scrolling.
      if (e.timeStamp - at > 80) return
      let t = performance.now()
      const glide = (now: number) => {
        move(speed * (now - t), x, y)
        speed *= 0.998 ** (now - t)
        t = now
        if (Math.abs(speed) > 0.05) frame = requestAnimationFrame(glide)
      }
      frame = requestAnimationFrame(glide)
    },
    { capture: true, passive: false },
  )
}

// Measuring before the font loads gives the wrong cell width. If it cannot load, open with the system font.
void Promise.allSettled([400, 500].map((w) => document.fonts.load(`${w} 13px "JetBrains Mono"`))).then(start)
