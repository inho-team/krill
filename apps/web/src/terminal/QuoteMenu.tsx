import { useLayoutEffect, useRef } from 'react'
import { EngineMark, engineOf } from '../agent/EngineMark.js'
import { useI18n } from '../i18n/index.js'
import type { quoteTargets } from './quote-targets.js'

export function QuoteMenu({
  keepOpen,
  choices,
  keyboard,
  back,
  choose,
  removed,
}: {
  keepOpen(): void
  choices: ReturnType<typeof quoteTargets>
  keyboard: boolean
  back(): void
  choose(add: (quote: string) => boolean): void
  removed: number
}) {
  const { t } = useI18n()
  const ref = useRef<HTMLDivElement>(null)
  const { targets, engines, start } = choices
  useLayoutEffect(() => {
    const menu = ref.current!
    const trigger = menu.previousElementSibling!
    const position = () => {
      const anchor = trigger.getBoundingClientRect()
      const width = menu.offsetWidth
      const left = anchor.right + 6 + width <= innerWidth - 6 ? anchor.right + 6 : anchor.left - width - 6
      menu.style.left = Math.max(6, Math.min(left, innerWidth - width - 6)) + 'px'
      menu.style.top = Math.max(6, Math.min(anchor.top - 7, innerHeight - menu.offsetHeight - 6)) + 'px'
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(menu)
    window.addEventListener('resize', position)
    menu.parentElement?.addEventListener('scroll', position)
    if (keyboard) menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
      menu.parentElement?.removeEventListener('scroll', position)
    }
  }, [keyboard])
  return (
    <div
      className="terminal-menu quote-menu"
      role="menu"
      aria-label={t('term.addToChat')}
      ref={ref}
      onPointerEnter={keepOpen}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          back()
        }
      }}
    >
      {removed > 0 && <p>{t('term.removedHidden', { count: removed })}</p>}
      <h4>{t('term.addToChat')}</h4>
      {targets.map((target) => (
        <button
          type="button"
          role="menuitem"
          key={target.key}
          tabIndex={-1}
          className="quote-target"
          disabled={target.disabled}
          title={target.title}
          onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
          onClick={() => choose(target.add)}
        >
          <i data-status={target.status} />
          <EngineMark agent={target.agent} size={14} />
          <div>
            <strong>{target.title}</strong>
            <small>
              {engineOf(target.agent).name} · {t(`agent.status.${target.status}`)}
            </small>
          </div>
        </button>
      ))}
      {engines.length > 0 && (
        <>
          <hr />
          <h4>{t('term.newAgent')}</h4>
          {engines.map((agent) => (
            <button
              role="menuitem"
              type="button"
              tabIndex={-1}
              key={agent}
              onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
              onClick={() => choose((quote) => start(agent, quote))}
            >
              <EngineMark agent={agent} size={15} />
              {engineOf(agent).name}
            </button>
          ))}
        </>
      )}
    </div>
  )
}
