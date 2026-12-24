/// <reference lib="dom" />
// 앱 안의 WebView에서 도는 터미널. scripts/build-terminal.mts가 한 파일로 묶어 page.generated.ts에 넣는다.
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
    /** 앱이 처음 모양을 넣어 둔다. */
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
  // 한글을 조합하는 동안 보이는 글이 이 색을 쓴다.
  document.documentElement.style.setProperty('--bg', theme.background!)
  document.documentElement.style.setProperty('--text', theme.foreground!)
  // 터미널 프로그램은 어두운 화면에 맞춘 색을 쓴다. 바탕에 묻히는 글자만 짙거나 옅게 바꾼다.
  return { theme, fontSize, minimumContrastRatio: light ? 4.5 : 3 }
}

function start() {
  const term = new Terminal({
    ...styleOf(window.pitterLook),
    fontFamily: FONT,
    fontWeightBold: 500,
    // JetBrains Mono의 줄은 글자 크기의 1.32배라 DESIGN.md의 1.38에 맞추려고 조금 늘린다.
    lineHeight: 1.05,
    scrollback: 5000,
    // 손가락으로 끌어 넘기므로 막대는 자리만 알린다.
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
  /** 조합하던 한글을 먼저 보낸 뒤 보낸다. */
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
        // Pitter 데몬의 스냅샷은 그때 크기로 그려야 글자가 겹치지 않는다.
        if (answered && (m.cols !== term.cols || m.rows !== term.rows)) term.resize(m.cols, m.rows)
        // reset()은 바로 실행되고 write()는 줄을 서므로, 지우기도 함께 줄을 세운다.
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

/** 폭 때문에 나뉜 줄을 이어 마지막 글을 돌려준다. */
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

/** 손가락으로 끌면 지난 글을 본다. 화면을 통째로 쓰는 프로그램에는 휠로 전한다. */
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
      // 끈 뒤의 누름으로 자판이 열리지 않게 한다.
      e.preventDefault()
      e.stopPropagation()
      const { x, y, at } = last
      // 멈췄다가 뗀 손은 흘려보내지 않는다.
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

// 글꼴을 읽기 전에 재면 칸 폭이 틀린다. 못 읽어도 시스템 글꼴로 연다.
void Promise.allSettled([400, 500].map((w) => document.fonts.load(`${w} 13px "JetBrains Mono"`))).then(start)
