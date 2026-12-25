import { PaneSubmenu } from './PaneSubmenu.js'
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
  const { targets, engines, start } = choices
  return (
    <PaneSubmenu keyboard={keyboard} keepOpen={keepOpen} back={back} label={t('term.addToChat')}>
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
    </PaneSubmenu>
  )
}
