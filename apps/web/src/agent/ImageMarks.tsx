import { ImageIcon } from 'lucide-react'
import { useLayoutEffect, useRef, type RefObject, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import type { Prompt } from './image-references.js'

/** The textarea handles typing and Hangul composition. Only the references are drawn, in a layer with the same width and font. */
export function ImageMarks({
  box,
  prompt,
  numbers,
}: {
  box: RefObject<HTMLTextAreaElement | null>
  prompt: Prompt
  numbers: number[]
}) {
  const { t } = useI18n()
  const layer = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const field = box.current,
      el = layer.current
    if (!field || !el) return
    const selection = () => {
      const start = field.selectionStart,
        end = field.selectionEnd
      el.querySelectorAll<HTMLElement>('[data-image-reference]').forEach((node, i) => {
        const mark = prompt.marks[i]
        node.toggleAttribute('data-selected', !!mark && mark.start >= start && mark.end <= end)
      })
    }
    selection()
    field.addEventListener('select', selection)
    return () => field.removeEventListener('select', selection)
  }, [box, prompt.marks])
  useLayoutEffect(() => {
    const field = box.current,
      el = layer.current
    if (!field || !el) return
    const scroll = () => {
      el.scrollTop = field.scrollTop
      el.scrollLeft = field.scrollLeft
    }
    const align = () => {
      const css = getComputedStyle(field)
      Object.assign(el.style, {
        width: field.clientWidth + 'px',
        height: field.clientHeight + 'px',
        font: css.font,
        letterSpacing: css.letterSpacing,
        lineHeight: css.lineHeight,
        whiteSpace: css.whiteSpace,
        padding: css.padding,
        wordBreak: css.wordBreak,
        overflowWrap: css.overflowWrap,
      })
      scroll()
    }
    align()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(align)
    observer?.observe(field)
    field.addEventListener('scroll', scroll)
    return () => {
      observer?.disconnect()
      field.removeEventListener('scroll', scroll)
    }
  }, [box])
  const parts: ReactNode[] = []
  let at = 0
  for (const m of prompt.marks) {
    parts.push(
      prompt.text.slice(at, m.start),
      <span key={m.file}>
        {prompt.text.slice(m.start, m.end)}
        <span data-image-reference={numbers[m.file]}>
          <ImageIcon size={12} />
          {t('attach.number', { n: numbers[m.file]! })}
        </span>
      </span>,
    )
    at = m.end
  }
  return (
    <div ref={layer} className="image-marks" aria-hidden>
      {parts}
      {prompt.text.slice(at)}
      {'\u200b'}
    </div>
  )
}
