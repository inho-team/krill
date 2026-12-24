import { SidePanelIcon } from '../theme/icons.js'

/**
 * 창 맨 위 줄(h40)은 따로 헤더를 두지 않고 레일·왼쪽 패널·탭 행·오른쪽 패널이 나눠 쓴다.
 * 이 줄은 왼쪽 패널의 몫이다: 맥 신호등의 나머지 자리와 로고.
 */
export function BrandRow({ label, onClose }: { label: string; onClose(): void }) {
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
      <img src="./pitter-mark.svg" alt="Pitter logo" style={{ width: 30, height: 18, objectFit: 'contain' }} />
      <strong style={{ fontSize: 13.5 }}>Pitter</strong>
      <button className="fold-panel" onClick={onClose} aria-label={label} title={label}>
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
