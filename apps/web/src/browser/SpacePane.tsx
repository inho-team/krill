import { BROWSER_AGENT_SIZE } from '@krill/protocol'
import { useEffect, useState } from 'react'
import { useKrill, type KrillStore, type SpaceTab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { browserErrorText } from './BrowserPane.js'

const EVERY_MS = 500
/** 멈춘 페이지는 화면을 찍는 일에 답하지 않을 수 있다. 이만큼 기다리고 다시 찍는다. */
const CAPTURE_LIMIT_MS = 3000
const percent = (n: number, all: number) => `${Math.min(100, Math.max(0, (n / all) * 100))}%`

/**
 * 에이전트 공간 보기. 페이지를 이 칸에 놓지 않고 찍은 그림만 보이므로 눌러도 입력이 들어가지 않는다.
 * 직접 조작은 제어권(3단계)이 생긴 뒤에 붙인다.
 */
export function SpacePane({ store, tab, active }: { store: KrillStore; tab: SpaceTab; active: boolean }) {
  const { t } = useI18n()
  const space = useKrill(store, (s) => s.browserSpaces).find((s) => s.id === tab.spaceId)
  const [picked, setPicked] = useState<string>()
  const [ending, setEnding] = useState(false)
  const [shot, setShot] = useState<{ pageId: string; url: string }>()

  const pages = space?.pages ?? []
  const page = pages.find((p) => p.id === picked) ?? pages.find((p) => p.id === space?.last?.pageId) ?? pages.at(-1)
  const watching = active && page && !page.sleeping ? page.id : undefined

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
          : undefined
  const finish = () => {
    setEnding(true)
    store.client.browser.finishSpace(space.id).catch((e: unknown) => {
      setEnding(false)
      store.notify(new Error(browserErrorText(e, t)))
    })
  }

  return (
    <section
      aria-label={space.name}
      data-active-pane={active || undefined}
      style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 12 }}
    >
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
        {space.running ? (
          <span style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <span
              aria-hidden="true"
              style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--accent)' }}
            />
            <span>{t('space.driving', { name: space.who ?? t('space.agent') })}</span>
          </span>
        ) : (
          <span style={{ flex: 'none', fontSize: 12, color: 'var(--muted)' }}>{t('space.watching')}</span>
        )}
        <button
          title={t('space.finishHint')}
          disabled={ending}
          onClick={finish}
          style={{
            flex: 'none',
            height: 24,
            padding: '0 10px',
            borderRadius: 6,
            border: '1px solid var(--line2)',
            fontSize: 12,
            color: 'var(--redtext)',
            opacity: ending ? 0.45 : 1,
          }}
        >
          {t('space.finish')}
        </button>
      </div>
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
        style={{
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
          (shot && shot.pageId === page?.id && (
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
      </div>
    </section>
  )
}
