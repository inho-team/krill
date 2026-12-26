// 시안의 인라인 SVG 아이콘(01-design-mockup 3.6절). viewBox 0 0 24 24, 선 아이콘은 둥근 끝.
import type { CSSProperties, ReactNode } from 'react'

type P = {
  size?: number
  stroke?: number
  color?: string
  style?: CSSProperties
  fill?: boolean
  [k: `data-${string}`]: string
}

function Svg({ size = 16, stroke = 2, color, style, fill, children, ...rest }: P & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill ? 'currentColor' : 'none'}
      stroke={fill ? 'none' : (color ?? 'currentColor')}
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flex: 'none', ...style }}
      {...rest}
    >
      {children}
    </svg>
  )
}

export const GearIcon = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  </Svg>
)
export const PuzzleIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4 8.5h4.2a2.4 2.4 0 1 1 4.6 0H17v4.2a2.4 2.4 0 1 1 0 4.6V20h-4.4a2.3 2.3 0 1 0-4.2 0H4v-3.9a2.3 2.3 0 1 0 0-4.2z" />
  </Svg>
)
export const CutIcon = (p: P) => (
  <Svg {...p}>
    <circle cx="6" cy="6.5" r="2.5" />
    <circle cx="6" cy="17.5" r="2.5" />
    <path d="M8 8l12 10M8 16L20 6" />
  </Svg>
)
export const PersonPlusIcon = (p: P) => (
  <Svg {...p}>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6" />
  </Svg>
)
export const ChevronLeft = (p: P) => (
  <Svg {...p}>
    <path d="m15 6-6 6 6 6" />
  </Svg>
)
export const CheckIcon = (p: P) => (
  <Svg {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Svg>
)
export const ClockIcon = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Svg>
)
export const ChevronDown = (p: P) => (
  <Svg {...p}>
    <path d="m6 9 6 6 6-6" />
  </Svg>
)
export const MailIcon = (p: P) => (
  <Svg {...p}>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="m4 8 8 5.5L20 8" />
  </Svg>
)
export const TerminalIcon = (p: P) => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <path d="m7 9 3 3-3 3M12.5 15H17" />
  </Svg>
)
export const AgentIcon = (p: P) => (
  <Svg {...p}>
    <rect x="4" y="7" width="16" height="12" rx="3" />
    <path d="M12 7V4M9 12h.01M15 12h.01M9.5 15.5h5" />
  </Svg>
)
export const GlobeIcon = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3" />
  </Svg>
)
export const PickIcon = (p: P) => (
  <Svg {...p}>
    <path d="M20 10V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5" />
    <path d="m12 12 8 3-3.5 1.5L15 20z" />
  </Svg>
)
export const CloseIcon = (p: P) => (
  <Svg {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Svg>
)
export const PlusIcon = (p: P) => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
)
export const StarIcon = (p: P) => (
  <Svg {...p} fill>
    <path d="m12 3 2.7 5.8 6.3.8-4.6 4.4 1.2 6.3L12 17.2l-5.6 3.1 1.2-6.3L3 9.6l6.3-.8z" />
  </Svg>
)
export const DotsIcon = (p: P) => (
  <Svg {...p} fill>
    <circle cx="5" cy="12" r="1.6" />
    <circle cx="12" cy="12" r="1.6" />
    <circle cx="19" cy="12" r="1.6" />
  </Svg>
)
export const DefaultBranchIcon = (p: P) => (
  <Svg {...p}>
    <circle cx="6" cy="6" r="2.5" />
    <circle cx="6" cy="18" r="2.5" />
    <path d="M6 8.5v7" />
  </Svg>
)
export const WorktreeIcon = (p: P) => (
  <Svg {...p}>
    <circle cx="6" cy="6" r="2.5" />
    <circle cx="18" cy="12" r="2.5" />
    <path d="M6 8.5c0 3 3 3.5 9.5 3.5" />
  </Svg>
)
export const OpenTerminalsIcon = (p: P) => (
  <Svg {...p}>
    <path d="m5 7 5 5-5 5M12 17h7" />
  </Svg>
)
export const PlugIcon = (p: P) => (
  <Svg {...p}>
    <path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4" />
  </Svg>
)
export const BroomIcon = (p: P) => (
  <Svg {...p}>
    <path d="M19 4l-7 8M9.5 10.5l5 4.5-2 5.5L4 14zM8.5 17.5l1.5-2" />
  </Svg>
)
export const PulseIcon = (p: P) => (
  <Svg {...p}>
    <path d="M3 12h4l3-8 4 16 3-8h4" />
  </Svg>
)
export const ServerIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4 4h16v7H4zM4 13h16v7H4zM8 7.5h.01M8 16.5h.01" />
  </Svg>
)
export const LogIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4 6h2M9 6h11M4 12h2M9 12h11M4 18h2M9 18h7" />
  </Svg>
)
export const DownloadIcon = (p: P) => (
  <Svg {...p}>
    <path d="M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14" />
  </Svg>
)
export const ShieldIcon = (p: P) => (
  <Svg {...p}>
    <path d="M12 3 5 6v5c0 4.5 3 8.5 7 10 4-1.5 7-5.5 7-10V6z" />
  </Svg>
)
export const MicIcon = (p: P) => (
  <Svg {...p}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </Svg>
)
export const ArrowUpIcon = (p: P) => (
  <Svg {...p}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </Svg>
)
export const BackIcon = (p: P) => (
  <Svg {...p}>
    <path d="m15 18-6-6 6-6" />
  </Svg>
)
export const ForwardIcon = (p: P) => (
  <Svg {...p}>
    <path d="m9 18 6-6-6-6" />
  </Svg>
)
export const ArrowDownIcon = (p: P) => (
  <Svg {...p}>
    <path d="M12 5v14M6 13l6 6 6-6" />
  </Svg>
)
export const TicketsIcon = (p: P) => (
  <Svg {...p}>
    <rect x="3.5" y="3.5" width="17" height="17" rx="3" />
    <path d="m8 12 3 3 5-6" />
  </Svg>
)
/** Git 브랜치(3.6절): 13/2.2(패널), 20/2(모바일 머리). */
export const BranchIcon = (p: P) => (
  <Svg {...p}>
    <circle cx="6" cy="6" r="2.5" />
    <circle cx="6" cy="18" r="2.5" />
    <circle cx="18" cy="9" r="2.5" />
    <path d="M6 8.5v7M18 11.5c0 3-4 3-10 5" />
  </Svg>
)
/** 파일 탭(시안에 없음: 문서 모양 선 아이콘). */
export const FileIcon = (p: P) => (
  <Svg {...p}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5" />
  </Svg>
)
export const FolderIcon = (p: P) => (
  <Svg {...p}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </Svg>
)
export const CupIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10h1.5a2.5 2.5 0 0 1 0 5H17M8 3v3M12 3v3" />
  </Svg>
)
export const ExpandIcon = (p: P) => (
  <Svg {...p}>
    <path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" />
  </Svg>
)
export const RefreshIcon = (p: P) => (
  <Svg {...p}>
    <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4" />
  </Svg>
)
export const WorkflowIcon = (p: P) => (
  <Svg {...p}>
    <path d="M6 4h4v4H6zM14 16h4v4h-4zM8 8v4a2 2 0 0 0 2 2h6v2" />
  </Svg>
)
export const PencilIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" />
  </Svg>
)
/** 칸반(세 열). */
export const KanbanIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z" />
  </Svg>
)
/** 휴대폰(기기 탭·새 시뮬레이터). */
export const PhoneIcon = (p: P) => (
  <Svg {...p}>
    <path d="M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM11 18h2" />
  </Svg>
)
export const MonitorIcon = (p: P) => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M12 16v4M8 20h8" />
  </Svg>
)
export const HomeIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4 11l8-7 8 7M6 9.5V20h12V9.5" />
  </Svg>
)
export const RotateIcon = (p: P) => (
  <Svg {...p}>
    <path d="M20 12a8 8 0 1 1-2.3-5.7L20 8.6M20 4v4.6h-4.6" />
  </Svg>
)
export const RecentsIcon = (p: P) => (
  <Svg {...p}>
    <rect x="5" y="5" width="14" height="14" rx="2.5" />
  </Svg>
)
export const VolumeUpIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM18.5 9v6M15.5 12h6" />
  </Svg>
)
export const SoundIcon = ({ off, ...p }: P & { off?: boolean }) => (
  <Svg {...p}>
    <path
      d={`M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z${off ? 'M21 9.5l-5 5M16 9.5l5 5' : 'M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11'}`}
    />
  </Svg>
)
export const VolumeDownIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 12h6" />
  </Svg>
)
export const LockIcon = (p: P) => (
  <Svg {...p}>
    <rect x="6" y="11" width="12" height="9" rx="2" />
    <path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
  </Svg>
)
export const UndoIcon = (p: P) => (
  <Svg {...p}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </Svg>
)
export const KeyboardIcon = (p: P) => (
  <Svg {...p}>
    <path d="M3 7h18v10H3zM7 10h.01M11 10h.01M15 10h.01M8 14h8" />
  </Svg>
)
export const CopyIcon = (p: P) => (
  <Svg {...p}>
    <path d="M9 9h10v11H9zM5 15V4h10" />
  </Svg>
)
export const PowerIcon = (p: P) => (
  <Svg {...p}>
    <path d="M12 3v8M6.3 6.3a8 8 0 1 0 11.4 0" />
  </Svg>
)
/** 끌어서 옮기는 손잡이. */
export const GripIcon = (p: P) => (
  <Svg {...p}>
    <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" />
  </Svg>
)
export const MoreIcon = (p: P) => (
  <Svg {...p}>
    <path d="M5 12h.01M12 12h.01M19 12h.01" />
  </Svg>
)
/** 양옆 패널 서랍 열기. */
export const SidePanelIcon = ({ side, ...p }: P & { side: 'left' | 'right' }) => (
  <Svg {...p}>
    <path d={`M4 5h16v14H4zM${side === 'left' ? 9.5 : 14.5} 5v14`} />
  </Svg>
)
export const ChatIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4 5h16v11H11l-5 4v-4H4z" />
  </Svg>
)
export const PopOutIcon = (p: P) => (
  <Svg {...p}>
    <path d="M13 5h6v6M19 5l-9 9M10 5H5v14h14v-5" />
  </Svg>
)
export const BottomPanelIcon = (p: P) => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 14h18" />
  </Svg>
)
export const CalendarIcon = (p: P) => (
  <Svg {...p}>
    <rect x="3" y="5" width="18" height="16" rx="3" />
    <path d="M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2" />
  </Svg>
)
/** 3D 장면. */
export const CubeIcon = (p: P) => (
  <Svg {...p}>
    <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.500M12 12v9" />
  </Svg>
)
/** 영상(레일의 Videos). */
export const FilmIcon = (p: P) => (
  <Svg {...p}>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="m10 9.5 4.5 2.5-4.5 2.5z" />
  </Svg>
)
/** 펼친 책(지식). */
export const BookIcon = (p: P) => (
  <Svg {...p}>
    <path d="M12 6.5C10 5 7 4.500 3 4.500v14c4 0 7 .5 9 2 2-1.500 5-2 9-2v-14c-4 0-7 .5-9 2zM12 6.500v14" />
  </Svg>
)
export const SearchIcon = (p: P) => (
  <Svg {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-4-4" />
  </Svg>
)
export const WrenchIcon = (p: P) => (
  <Svg {...p}>
    <path d="M20 7.5a5 5 0 0 1-6.800 5L7 18.700A1.900 1.900 0 0 1 4.300 16l6.200-6.200a5 5 0 0 1 6.700-6L14 7l.4 2.600 2.600.4z" />
  </Svg>
)
export const ThoughtIcon = (p: P) => (
  <Svg {...p}>
    <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.700 10.700c.6.5.9 1.100 1 1.800h5.400c.1-.7.4-1.300 1-1.800A6 6 0 0 0 12 3z" />
  </Svg>
)
/** 겹친 판(스페이스). */
export const LayersIcon = (p: P) => (
  <Svg {...p}>
    <path d="m12 3 9 4.500-9 4.500-9-4.500zM3 12l9 4.500 9-4.500M3 16.500 12 21l9-4.500" />
  </Svg>
)
/** 나란히 놓인 카드(작업 현장). */
export const WorkIcon = (p: P) => (
  <Svg {...p}>
    <path d="M4 4h7v9H4zM15 4h5v5h-5zM15 13h5v7h-5zM4 17h7v3H4z" />
  </Svg>
)
export const BellIcon = (p: P) => (
  <Svg {...p}>
    <path d="M6 9.500a6 6 0 0 1 12 0c0 5 2 6.500 2 6.500H4s2-1.500 2-6.500M10 20a2.200 2.200 0 0 0 4 0" />
  </Svg>
)
export const AlertIcon = (p: P) => (
  <Svg {...p}>
    <path d="M12 3 2 20h20zM12 10v4M12 17h.01" />
  </Svg>
)
