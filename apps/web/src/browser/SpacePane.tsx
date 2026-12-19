import { BROWSER_AGENT_SIZE } from '@krill/protocol'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useKrill, type KrillStore, type SpaceTab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { AddressBar, browserErrorText } from './AddressBar.js'
import { AskCard } from './AskCard.js'
import { usePlacedPage } from './usePlacedPage.js'

const EVERY_MS = 500
/** 멈춘 페이지는 화면을 찍는 일에 답하지 않을 수 있다. 이만큼 기다리고 다시 찍는다. */
const CAPTURE_LIMIT_MS = 3000
const HINT_MS = 4000
const percent = (n: number, all: number) => `${Math.min(100, Math.max(0, (n / all) * 100))}%`

/**
 * 에이전트 공간. 에이전트가 조작하는 동안에는 찍은 그림만 보이므로 눌러도 입력이 들어가지 않는다.
 * 가져오면 페이지를 이 칸에 놓아 직접 조작한다.
 */
export function SpacePane({ store, tab, active }: { store: KrillStore; tab: SpaceTab; active: boolean }) {
  const { t } = useI18n()
  const space = useKrill(store, (s) => s.browserSpaces).find((s) => s.id === tab.spaceId)
  const [picked, setPicked] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState(false)
  /** 돌려줄 때 로그인을 저장하기로 고른 사이트. */
  const [save, setSave] = useState<string>()
  const [shot, setShot] = useState<{ pageId: string; url: string }>()

  const pages = space?.pages ?? []
  const page = pages.find((p) => p.id === picked) ?? pages.find((p) => p.id === space?.last?.pageId) ?? pages.at(-1)
  const mine = space?.state === 'user'
  const watching = active && !mine && page && !page.sleeping ? page.id : undefined
  const { area, still } = usePlacedPage(page?.id, active && mine && !page?.sleeping && !page?.error)

  // 내가 조작하는 동안 열린 새 창(로그인 팝업 등)은 앞으로 온다.
  const known = useRef<string[]>([])
  const ids = pages.map((p) => p.id).join(' ')
  useEffect(() => {
    const fresh = pages.findLast((p) => p.openerId && !p.background && !known.current.includes(p.id))
    if (mine && known.current.length && fresh) setPicked(fresh.id)
    known.current = pages.map((p) => p.id)
    // 페이지가 생기거나 사라질 때만 본다.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, mine])
  useEffect(() => {
    if (!hint) return
    const timer = setTimeout(() => setHint(false), HINT_MS)
    return () => clearTimeout(timer)
  }, [hint])

  useEffect(() => {
    if (!watching) return
    let off = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = async () => {
      if (document.visibilityState === 'visible') {
        let limit: ReturnType<typeof setTimeout> | undefined
        const late = new Promise<string>((r) => (limit = setTimeout(r, CAPTURE_LIMIT_MS, '')))
        const shot = window.krill?.browser?.capture(watching) ?? Promise.resolve('')
        const url = await Promise.race([shot.catch(() => ''), late])
        clearTimeout(limit)
        if (off) return
        // 이동하는 순간처럼 찍지 못하면 앞의 그림을 그대로 둔다.
        if (url) setShot({ pageId: watching, url })
      }
      timer = setTimeout(look, EVERY_MS)
    }
    void look()
    return () => {
      off = true
      clearTimeout(timer)
    }
  }, [watching])

  if (!space) return null
  const point = space.last?.pageId === page?.id ? space.last?.point : undefined
  const why =
    space.state === 'interrupted'
      ? t('space.interrupted')
      : !page
        ? t('space.empty')
        : page.sleeping
          ? t('space.sleeping')
          : mine && page.error
            ? `${t('browser.failed')} ${page.error.text}`
            : undefined
  const api = store.client.browser
  const run = (p: Promise<void>) => {
    setBusy(true)
    void p.catch((e: unknown) => store.notify(new Error(browserErrorText(e, t)))).finally(() => setBusy(false))
  }
  const take = () => {
    setHint(false)
    run(api.takeSpace(space.id))
  }
  const name = space.who ?? t('space.agent')
  const site = mine && !space.kept ? page?.site : undefined
  const controls = (
    <>
      {mine ? (
        <Driver color="var(--blue)">{t('space.mine')}</Driver>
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
          onClick={() => {
            run(api.returnSpace(space.id, save !== undefined && save === site ? save : undefined))
            setSave(undefined)
          }}
          style={{
            ...small,
            background: 'var(--accent)',
            borderColor: 'transparent',
            color: '#fff',
            opacity: busy ? 0.45 : 1,
          }}
        >
          {t('space.return', { name })}
        </button>
      )}
      {(space.state === 'agent' || space.state === 'waiting') && (
        <button
          type="button"
          title={t('space.takeHint')}
          disabled={busy}
          onClick={take}
          style={{ ...small, color: 'var(--text)', opacity: busy ? 0.45 : 1 }}
        >
          {t('space.take')}
        </button>
      )}
      <button
        type="button"
        title={t('space.finishHint')}
        disabled={busy}
        onClick={() => run(api.finishSpace(space.id))}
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
      {space.ask && (
        <AskCard
          // 요청이 바뀌면 새 카드다. 앞의 카드에서 누르던 것을 잇지 않는다.
          key={space.ask.id}
          space={space}
          ask={space.ask}
          busy={busy}
          onTake={take}
          onAnswer={(allow) => run(api.answerSpace(space.id, space.ask!.id, allow))}
        />
      )}
      {space.kept && <div style={note}>{t('space.kept')}</div>}
      {site && (
        <label style={{ ...note, display: 'flex', alignItems: 'center', gap: 6 }}>
          <input
            type="checkbox"
            checked={save === site}
            onChange={(e) => setSave(e.target.checked ? site : undefined)}
          />
          {t('space.saveLogin', { site })}
        </label>
      )}
      {hint && !mine && (
        <div role="status" style={note}>
          {t('space.takeFirst')}
        </div>
      )}
      {pages.length > 1 && (
        <div style={{ flex: 'none', display: 'flex', gap: 4, paddingTop: 8, overflowX: 'auto' }}>
          {pages.map((p) => (
            <button
              key={p.id}
              aria-pressed={p.id === page?.id}
              title={p.url}
              onClick={() => setPicked(p.id)}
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
              {p.title || URL.parse(p.url)?.host || p.url}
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
          containerType: 'size',
        }}
      >
        {why ??
          (!mine && shot && shot.pageId === page?.id && (
            // 칸에 맞춰 줄이되 페이지의 비율을 지킨다. 그래야 누른 자리가 맞는다.
            <div
              style={{
                position: 'relative',
                width: `min(100cqw, calc(100cqh * ${BROWSER_AGENT_SIZE.width / BROWSER_AGENT_SIZE.height}))`,
                aspectRatio: `${BROWSER_AGENT_SIZE.width} / ${BROWSER_AGENT_SIZE.height}`,
                overflow: 'hidden',
                borderRadius: 8,
              }}
            >
              <img
                alt={page.title || page.url}
                draggable={false}
                src={shot.url}
                onClick={() => setHint(true)}
                style={{ display: 'block', width: '100%', height: '100%' }}
              />
              {point && (
                <span
                  data-point
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    left: percent(point.x, BROWSER_AGENT_SIZE.width),
                    top: percent(point.y, BROWSER_AGENT_SIZE.height),
                    width: 18,
                    height: 18,
                    margin: '-9px 0 0 -9px',
                    borderRadius: '50%',
                    border: '2px solid var(--accent)',
                    pointerEvents: 'none',
                  }}
                />
              )}
            </div>
          ))}
        {mine && still && (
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

/** 지금 누가 조작하는지. */
function Driver({ color, children }: { color: string; children: string }) {
  return (
    <span style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
      <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: '50%', background: color }} />
      <span>{children}</span>
    </span>
  )
}
