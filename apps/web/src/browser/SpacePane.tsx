import type { CSSProperties } from 'react'
import type { PitterStore, SpaceTab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { AddressBar } from './AddressBar.js'
import { AskCard } from './AskCard.js'
import { PageAskBar } from './PageAskBar.js'
import { PasskeyBar } from './PasskeyBar.js'
import { ScreenView } from './ScreenView.js'
import { usePageVoice } from './usePageVoice.js'
import { usePick } from './usePick.js'
import { usePlacedPage } from './usePlacedPage.js'
import { pageLabel, useSpace } from './useSpace.js'

/**
 * An agent space. While the agent operates it, only the streamed screen is shown, so presses do not reach it.
 * After taking over, the Mac's Pitter app places the page in this pane; other browsers operate it through screen streaming.
 */
export function SpacePane({ store, tab, active }: { store: PitterStore; tab: SpaceTab; active: boolean }) {
  const { t } = useI18n()
  const s = useSpace(store, tab)
  const { api, space, pages, page, mine, elsewhere, busy, name, site } = s
  const placed = mine && !s.remote
  const show = active && placed && !page?.sleeping && !page?.error
  const { area, still } = usePlacedPage(page?.id, show)
  const pick = usePick(store, page?.id, show, space?.session)
  const voice = usePageVoice(store, page?.id, show)
  if (!space) return null
  const controls = (
    <>
      {pick.button}
      {voice.button}
      {mine ? (
        <Driver color="var(--blue)">{t('space.mine')}</Driver>
      ) : elsewhere ? (
        <Driver color="var(--blue)">{t('space.elsewhere')}</Driver>
      ) : space.state === 'waiting' ? (
        <Driver color="var(--redtext)">{t('space.waiting')}</Driver>
      ) : space.running ? (
        <Driver color="var(--accent)">{t('space.driving', { name })}</Driver>
      ) : (
        <span style={{ flex: 'none', fontSize: 12, color: 'var(--muted)' }}>{t('space.watching')}</span>
      )}
      {mine && !space.kept && (
        <button
          type="button"
          disabled={busy}
          onClick={s.giveBack}
          style={{
            ...small,
            background: 'var(--accent-fill)',
            borderColor: 'transparent',
            color: 'var(--accent-on)',
            opacity: busy ? 0.45 : 1,
          }}
        >
          {t('space.return', { name })}
        </button>
      )}
      {!mine && space.state !== 'interrupted' && (
        <button
          type="button"
          title={elsewhere ? undefined : t('space.takeHint')}
          disabled={busy}
          onClick={s.take}
          style={{ ...small, color: 'var(--text)', opacity: busy ? 0.45 : 1 }}
        >
          {t(elsewhere ? 'space.takeHere' : 'space.take')}
        </button>
      )}
      <button
        type="button"
        title={t('space.finishHint')}
        disabled={busy}
        onClick={s.finish}
        style={{ ...small, color: 'var(--redtext)', opacity: busy ? 0.45 : 1 }}
      >
        {t('space.finish')}
      </button>
    </>
  )

  return (
    <section
      aria-label={space.name}
      data-active-pane={active || undefined}
      style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 12 }}
    >
      {mine && page ? (
        <AddressBar key={page.id} api={api} page={page} active={active}>
          {controls}
        </AddressBar>
      ) : (
        <div
          style={{
            flex: 'none',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '6px 10px',
            border: '1px solid var(--line2)',
            borderRadius: 8,
            background: 'var(--surface)',
          }}
        >
          <span
            className="mono"
            title={page?.url}
            style={{
              flex: 1,
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              fontSize: 12,
              color: 'var(--text4)',
            }}
          >
            {page?.url}
          </span>
          {controls}
        </div>
      )}
      {pick.below}
      {voice.below}
      {space.ask && (
        <AskCard
          // A changed request is a new card. Presses on the previous card do not carry over.
          key={space.ask.id}
          space={space}
          ask={space.ask}
          busy={busy}
          onTake={s.take}
          onAnswer={s.answer}
        />
      )}
      {placed && page?.prompt && (
        <PageAskBar key={page.prompt.id} ask={page.prompt} act={(a) => void api.act(page.id, a).catch(store.notify)} />
      )}
      {placed && page && <PasskeyBar page={page} act={(a) => void api.act(page.id, a).catch(store.notify)} />}
      {space.kept && <div style={note}>{t('space.kept')}</div>}
      {site && (
        <label style={{ ...note, display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={s.saving} onChange={(e) => s.setSaving(e.target.checked)} />
          {t('space.saveLogin', { site })}
        </label>
      )}
      {s.hint && (
        <div role="status" style={note}>
          {t(elsewhere ? 'space.takeHereFirst' : 'space.takeFirst')}
        </div>
      )}
      {pages.length > 1 && (
        <div style={{ flex: 'none', display: 'flex', gap: 4, paddingTop: 8, overflowX: 'auto' }}>
          {pages.map((p) => (
            <button
              key={p.id}
              aria-pressed={p.id === page?.id}
              title={p.url}
              onClick={() => s.pick(p.id)}
              style={{
                flex: 'none',
                maxWidth: 180,
                height: 24,
                padding: '0 10px',
                borderRadius: 6,
                fontSize: 12,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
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
        ref={area}
        data-rect="page"
        style={{
          position: 'relative',
          overflow: 'hidden',
          borderRadius: 8,
          flex: 1,
          minHeight: 0,
          marginTop: 10,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--muted)',
        }}
      >
        {s.why ??
          (active && page && !placed && (
            <ScreenView
              key={page.id}
              client={api}
              page={page}
              control={mine}
              driving={space.running}
              point={s.point}
              onBlocked={s.showHint}
            />
          ))}
        {pick.over}
        {placed && still && (
          <img
            data-still
            alt=""
            src={still}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
          />
        )}
      </div>
    </section>
  )
}

const small: CSSProperties = {
  flex: 'none',
  height: 24,
  padding: '0 10px',
  borderRadius: 6,
  border: '1px solid var(--line2)',
  fontSize: 12,
}
const note: CSSProperties = { flex: 'none', padding: '8px 10px 0', fontSize: 12, color: 'var(--text4)' }

/** Who is operating it now. */
function Driver({ color, children }: { color: string; children: string }) {
  return (
    <span style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
      <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: '50%', background: color }} />
      <span>{children}</span>
    </span>
  )
}
