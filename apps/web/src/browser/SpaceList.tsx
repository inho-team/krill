import type { BrowserSpaceView } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { GlobeIcon } from '../theme/icons.js'

const BADGE = {
  waiting: { background: 'var(--redbg)', color: 'var(--redtext)' },
  user: { background: 'var(--tagblue)', color: 'var(--blue)' },
  running: { background: 'var(--tagamber)', color: 'var(--hash)' },
  idle: { background: 'var(--taggray)', color: 'var(--text4)' },
  interrupted: { background: 'var(--taggray)', color: 'var(--muted)' },
}
const cut = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const

/** The list of agent browser spaces. Pressing one opens a viewing tab. */
export function SpaceList({ spaces, onOpen }: { spaces: BrowserSpaceView[]; onOpen(id: string): void }) {
  const { t } = useI18n()
  // Shows spaces that need an answer first.
  const sorted = spaces.toSorted((a, b) => Number(b.state === 'waiting') - Number(a.state === 'waiting'))
  return sorted.map((s) => {
    const status = s.state !== 'agent' ? s.state : s.running ? 'running' : 'idle'
    const page = s.pages.find((p) => p.id === s.last?.pageId) ?? s.pages.at(-1)
    const detail = [s.who, s.ticket, URL.parse(page?.url ?? '')?.host].filter(Boolean).join(' · ')
    return (
      <button
        key={s.id}
        className="row"
        title={s.name}
        onClick={() => onOpen(s.id)}
        style={{
          width: '100%',
          minHeight: 44,
          display: 'flex',
          alignItems: 'flex-start',
          gap: 10,
          padding: '11px 4px 11px 8px',
          borderRadius: 8,
          textAlign: 'left',
        }}
      >
        <span
          aria-hidden="true"
          style={{
            width: 30,
            height: 30,
            flex: 'none',
            borderRadius: '50%',
            background: 'var(--taggray)',
            color: 'var(--text3)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <GlobeIcon size={15} />
        </span>
        <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ ...cut, fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>{s.name}</span>
            <span
              style={{
                marginLeft: 'auto',
                flex: 'none',
                padding: '1px 6px',
                borderRadius: 4,
                fontSize: 10.5,
                fontWeight: 600,
                lineHeight: '15px',
                ...BADGE[status],
              }}
            >
              {t(`space.status.${status}`)}
            </span>
          </span>
          {detail && <span style={{ ...cut, fontSize: 12, color: 'var(--text4)' }}>{detail}</span>}
        </span>
      </button>
    )
  })
}
