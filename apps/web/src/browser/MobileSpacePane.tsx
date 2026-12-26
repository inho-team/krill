import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { PitterStore, SpaceTab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { BackIcon, CopyIcon, KeyboardIcon, RefreshIcon } from '../theme/icons.js'
import { AskCard } from './AskCard.js'
import { ScreenView, type ScreenHandle } from './ScreenView.js'
import { pageLabel, useSpace } from './useSpace.js'

/** An agent space viewed on a phone (mockup section 5.4). After taking over, it is operated through screen streaming. */
export function MobileSpacePane({ store, tab, active }: { store: PitterStore; tab: SpaceTab; active: boolean }) {
  const { t } = useI18n()
  const s = useSpace(store, tab)
  const [typing, setTyping] = useState(false)
  const [noPaste, setNoPaste] = useState(false)
  const view = useRef<ScreenHandle>(null)
  const { space, page, mine } = s
  useEffect(() => {
    if (!noPaste) return
    const timer = setTimeout(() => setNoPaste(false), 4000)
    return () => clearTimeout(timer)
  }, [noPaste])
  if (!space) return null

  const paste = async () => {
    try {
      view.current?.paste(await navigator.clipboard.readText())
    } catch {
      setNoPaste(true)
    }
  }
  const [color, who] = mine
    ? ['var(--blue)', t('space.mine')]
    : s.elsewhere
      ? ['var(--blue)', t('space.elsewhere')]
      : space.state === 'waiting'
        ? ['var(--redtext)', t('space.waiting')]
        : space.running
          ? ['var(--accent)', t('space.driving', { name: s.name })]
          : ['var(--muted)', t('space.watching')]
  const handoff = space.state === 'waiting' && space.ask?.kind === 'handoff'
  const hint = noPaste
    ? t('space.noPaste')
    : s.hint
      ? t(s.elsewhere ? 'space.takeHereFirst' : 'space.takeOverFirst')
      : undefined

  return (
    <section
      aria-label={space.name}
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: '10px 12px 16px',
      }}
    >
      {!typing && page && (
        <div
          className="mono"
          style={{
            ...cut,
            flex: 'none',
            padding: '10px 12px',
            borderRadius: 10,
            border: '1px solid var(--line2)',
            background: 'var(--surface)',
            fontSize: 12,
            color: 'var(--text4)',
          }}
        >
          {page.url}
        </div>
      )}
      {space.ask && (
        <AskCard
          key={space.ask.id}
          mobile
          space={space}
          ask={space.ask}
          busy={s.busy}
          onTake={s.take}
          onAnswer={s.answer}
        />
      )}
      {!typing && s.pages.length > 1 && (
        <div style={{ flex: 'none', display: 'flex', gap: 6, overflowX: 'auto' }}>
          {s.pages.map((p) => (
            <button
              key={p.id}
              aria-pressed={p.id === page?.id}
              onClick={() => s.pick(p.id)}
              style={{
                ...cut,
                flex: 'none',
                maxWidth: 180,
                height: 44,
                padding: '0 12px',
                borderRadius: 10,
                fontSize: 13,
                background: p.id === page?.id ? 'var(--line)' : 'transparent',
                color: p.id === page?.id ? 'var(--text)' : 'var(--muted)',
              }}
            >
              {pageLabel(p)}
            </button>
          ))}
        </div>
      )}
      <div
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          borderRadius: 12,
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          color: 'var(--muted)',
        }}
      >
        {s.why ??
          (active && page && (
            <ScreenView
              key={page.id}
              ref={view}
              client={s.api}
              page={page}
              control={mine}
              mobile
              point={s.point}
              onBlocked={s.showHint}
              onTyping={setTyping}
            />
          ))}
      </div>
      {hint && (
        <div role="status" style={{ flex: 'none', fontSize: 13, color: 'var(--text3)' }}>
          {hint}
        </div>
      )}
      {mine && page && (
        <div role="toolbar" aria-label={t('space.tools')} style={{ flex: 'none', display: 'flex', gap: 4 }}>
          <Tool label={t('browser.back')} disabled={!page.canGoBack} onClick={() => s.run(s.api.back(page.id))}>
            <BackIcon size={20} />
          </Tool>
          <Tool label={t('browser.reload')} onClick={() => s.run(s.api.reload(page.id))}>
            <RefreshIcon size={19} />
          </Tool>
          <Tool label={t('space.paste')} onClick={() => void paste()}>
            <CopyIcon size={19} />
          </Tool>
          <Tool label={t('space.keyboard')} pressed={typing} onClick={() => view.current?.keys(!typing)}>
            <KeyboardIcon size={20} />
          </Tool>
        </div>
      )}
      {!typing && s.site && (
        <label
          style={{
            flex: 'none',
            minHeight: 44,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            fontSize: 13,
            color: 'var(--text3)',
          }}
        >
          <input
            type="checkbox"
            checked={s.saving}
            onChange={(e) => s.setSaving(e.target.checked)}
            style={{ width: 20, height: 20, flex: 'none' }}
          />
          {t('space.saveLogin', { site: s.site })}
        </label>
      )}
      {!typing && (
        <div style={{ flex: 'none', minHeight: 44, display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            aria-hidden="true"
            style={{ width: 6, height: 6, flex: 'none', borderRadius: '50%', background: color }}
          />
          <span style={{ ...cut, flex: 1, fontSize: 12, color: 'var(--text3)' }}>{who}</span>
          {mine && !space.kept && (
            <button disabled={s.busy} onClick={s.giveBack} style={{ ...big, ...accent, opacity: s.busy ? 0.45 : 1 }}>
              {t('space.return', { name: s.name })}
            </button>
          )}
          {!mine && !handoff && space.state !== 'interrupted' && (
            <button
              disabled={s.busy}
              onClick={s.take}
              style={{ ...big, border: '1px solid var(--line2)', color: 'var(--text)', opacity: s.busy ? 0.45 : 1 }}
            >
              {t(s.elsewhere ? 'space.takeHere' : 'space.ask.take')}
            </button>
          )}
          {/* Placed only on leftover spaces, so a space in use by an agent is not deleted by a stray tap on a phone. */}
          {(space.kept || space.state === 'interrupted') && (
            <button
              disabled={s.busy}
              onClick={s.finish}
              style={{ ...big, border: '1px solid var(--line2)', color: 'var(--redtext)' }}
            >
              {t('space.finish')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}

function Tool(p: { label: string; disabled?: boolean; pressed?: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      aria-label={p.label}
      title={p.label}
      disabled={p.disabled}
      {...(p.pressed === undefined ? {} : { 'aria-pressed': p.pressed })}
      // Keeps the press from moving focus and closing the keyboard.
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={p.onClick}
      style={{
        flex: 1,
        height: 44,
        borderRadius: 10,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: p.pressed ? 'var(--accent)' : 'var(--text3)',
        background: p.pressed ? 'var(--line)' : 'var(--surface)',
        opacity: p.disabled ? 0.45 : 1,
      }}
    >
      {p.children}
    </button>
  )
}

const cut = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const
const big: CSSProperties = { flex: 'none', height: 44, padding: '0 16px', borderRadius: 10, fontSize: 14 }
const accent: CSSProperties = { background: 'var(--accent-fill)', color: 'var(--accent-on)', fontWeight: 600 }
