import { EditorView, ViewPlugin } from '@codemirror/view'

/** Draws only as much as the screen height even for long files. If the document is unchanged, only the visible range's position is updated. */
export function minimap(label: string) {
  return ViewPlugin.define((view) => {
    const rail = document.createElement('div')
    rail.className = 'editor-minimap'
    const canvas = document.createElement('canvas')
    const marker = document.createElement('div')
    const control = document.createElement('div')
    control.tabIndex = 0
    control.setAttribute('role', 'slider')
    control.setAttribute('aria-label', label)
    control.setAttribute('aria-orientation', 'vertical')
    control.setAttribute('aria-valuemin', '1')
    rail.append(canvas, marker, control)
    view.dom.after(rail)
    let frame = 0,
      dirty = true
    const draw = () => {
      frame = 0
      const doc = view.state.doc
      const height = Math.min(rail.clientHeight, doc.lines * 3)
      if (!height) return
      if (dirty) {
        dirty = false
        canvas.width = 88
        canvas.height = height
        canvas.style.height = height + 'px'
        const ctx = canvas.getContext('2d')
        if (!ctx) return
        const rows = Math.min(height, doc.lines)
        // Rows shorter than 1 pixel are sampled at a fixed interval.
        for (let r = 0; r < rows; r++) {
          const text = doc
            .line(1 + Math.floor((r * doc.lines) / rows))
            .text.slice(0, 100)
            .replaceAll('\t', '  ')
          for (const match of text.matchAll(/\S+/g)) {
            ctx.fillRect(
              3 + match.index,
              Math.floor((r * height) / rows),
              match[0].length,
              Math.max(1, Math.floor(height / rows) - 1),
            )
          }
        }
        control.style.height = height + 'px'
        control.setAttribute('aria-valuemax', String(doc.lines))
      }
      const scroll = view.scrollDOM
      const start = doc.lineAt(view.lineBlockAtHeight(Math.max(0, scroll.scrollTop)).from).number
      const end = doc.lineAt(
        view.lineBlockAtHeight(Math.min(view.contentHeight, scroll.scrollTop + scroll.clientHeight)).to,
      ).number
      marker.style.top = ((start - 1) * height) / doc.lines + 'px'
      marker.style.height = Math.max(1, ((end - start + 1) * height) / doc.lines) + 'px'
      control.setAttribute('aria-valuenow', String(doc.lineAt(view.state.selection.main.head).number))
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw)
    }
    const observer = new ResizeObserver(() => {
      dirty = true
      schedule()
    })
    observer.observe(rail)
    view.scrollDOM.addEventListener('scroll', schedule)
    const go = (line: number) => {
      const doc = view.state.doc
      const pos = doc.line(Math.max(1, Math.min(doc.lines, line))).from
      view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) })
    }
    const point = (e: PointerEvent) => {
      const rect = control.getBoundingClientRect()
      if (rect.height) go(1 + Math.floor(((e.clientY - rect.top) * view.state.doc.lines) / rect.height))
    }
    control.onpointerdown = (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      control.setPointerCapture(e.pointerId)
      point(e)
      view.focus()
    }
    control.onpointermove = (e) => {
      if (control.hasPointerCapture(e.pointerId)) point(e)
    }
    control.onkeydown = (e) => {
      const doc = view.state.doc
      const line = doc.lineAt(view.state.selection.main.head).number
      const target: Record<string, number> = {
        ArrowUp: line - 1,
        ArrowDown: line + 1,
        PageDown: line + 20,
        PageUp: line - 20,
        Home: 1,
        End: doc.lines,
      }
      const next = target[e.key]
      if (next === undefined) return
      e.preventDefault()
      go(next)
    }
    schedule()
    return {
      update(update) {
        dirty ||= update.docChanged
        schedule()
      },
      destroy() {
        observer.disconnect()
        view.scrollDOM.removeEventListener('scroll', schedule)
        cancelAnimationFrame(frame)
        rail.remove()
      },
    }
  })
}
