import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { useEffect, useRef } from 'react'
import type { KrillStore, Pane } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { createInputBatcher } from './input.js'
import { xtermTheme } from './xterm-theme.js'

/** 터미널 한 칸(4.1절: mono 12.5px, 줄 높이 1.7, padding 16px 20px). */
export function TerminalPane({ store, pane, focus }: { store: KrillStore; pane: Pane; focus?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const { t } = useI18n()
  const endedLabel = useRef(t)
  useEffect(() => {
    endedLabel.current = t
  }, [t])
  // 제목이 바뀌어도 터미널을 다시 만들지 않도록 id만 쓴다.
  const { hostId, terminalId } = pane

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const term = new Terminal({
      fontFamily: "'JetBrains Mono', ui-monospace, monospace",
      fontSize: 12.5,
      lineHeight: 1.7,
      cursorBlink: false,
      allowProposedApi: false,
      scrollback: 5000,
      theme: xtermTheme(el),
    })
    termRef.current = term
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(el)
    const measure = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) fit.fit()
    }
    measure()
    const session = store.connectPane(
      { hostId, terminalId },
      { cols: Math.max(2, term.cols), rows: Math.max(1, term.rows) },
      {
        // reset()은 바로 실행되고 write()는 큐를 거치므로, 지우기도 큐에 넣어(ESC c) 순서를 지킨다.
        reset: () => term.write('\x1bc'),
        write: (d) => term.write(d),
        ended: (reason) => term.write(`\r\n\x1b[2m${endedLabel.current('term.ended', { reason })}\x1b[0m\r\n`),
      },
    )
    const batcher = createInputBatcher(session.input)
    const onData = term.onData((d) => batcher.push(d))
    // 포커스 칸은 커서 깜빡임으로 구분한다(칸 머리가 없음, 7.2절 Q5).
    const ta = term.textarea
    const onFocus = () => (term.options.cursorBlink = true)
    const onBlur = () => (term.options.cursorBlink = false)
    ta?.addEventListener('focus', onFocus)
    ta?.addEventListener('blur', onBlur)
    // 크기가 바뀌면 100ms 묶어서 한 번만 알린다.
    let timer: ReturnType<typeof setTimeout> | undefined
    const ro = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        measure()
        if (term.cols >= 2 && term.rows >= 1) session.resize(term.cols, term.rows)
      }, 100)
    })
    ro.observe(el)
    return () => {
      clearTimeout(timer)
      ro.disconnect()
      batcher.flush()
      onData.dispose()
      ta?.removeEventListener('focus', onFocus)
      ta?.removeEventListener('blur', onBlur)
      session.dispose()
      term.dispose()
      termRef.current = null
    }
  }, [store, hostId, terminalId])

  useEffect(() => {
    if (focus) termRef.current?.focus()
  }, [focus])

  return (
    <div style={{ flex: 1, minWidth: 0, minHeight: 0, padding: '16px 20px', background: 'var(--bg)', display: 'flex' }}>
      <div ref={ref} data-terminal={pane.terminalId} style={{ flex: 1, minWidth: 0, minHeight: 0 }} />
    </div>
  )
}
