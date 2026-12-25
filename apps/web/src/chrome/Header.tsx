import { SidePanelIcon } from '../theme/icons.js'

/**
 * 창 맨 위 줄(h40)은 따로 헤더를 두지 않고 레일·왼쪽 패널·탭 행·오른쪽 패널이 나눠 쓴다.
 * 이 줄은 왼쪽 패널의 몫이다: 맥 신호등의 나머지 자리, 로고, 앱 버전, 접기 단추.
 */
export function BrandRow(p: {
  showName?: boolean
  /** 브라우저로 접속하면 앱 버전을 모르므로 비운다. */
  version: string | undefined
  label: string
  onClose(): void
}) {
  return (
    <div
      className="titlebar-left"
      style={{
        boxSizing: 'content-box',
        height: 40,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        paddingRight: 8,
        borderBottom: '1px solid var(--line)',
      }}
    >
      <img src="./pitter-mark.svg" alt="Pitter" style={{ width: 30, height: 18, flex: 'none', objectFit: 'contain' }} />
      {p.showName && (
        <span data-app-name style={{ minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap', fontWeight: 600 }}>
          Pitter
        </span>
      )}
      {p.version && (
        <span
          data-app-version
          title={`v${p.version}`}
          style={{
            flex: 'none',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: 11.5,
            color: 'var(--muted)',
          }}
        >
          v{p.version}
        </span>
      )}
      <button className="fold-panel" onClick={p.onClose} aria-label={p.label} title={p.label}>
        <SidePanelIcon side="left" size={17} />
      </button>
    </div>
  )
}

/** 서랍을 여는 버튼(44×40). 탭 행의 양 끝에 둔다. */
export function PanelButton({ side, label, onClick }: { side: 'left' | 'right'; label: string; onClick(): void }) {
  return (
    <button
      data-opener={side}
      aria-label={label}
      title={label}
      onClick={onClick}
      style={{
        width: 44,
        height: 40,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: 'var(--text3)',
      }}
    >
      <SidePanelIcon size={18} side={side} />
    </button>
  )
}
