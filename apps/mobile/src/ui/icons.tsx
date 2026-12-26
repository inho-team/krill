import { useEffect, useState } from 'react'
import { AccessibilityInfo, Animated, Easing, useWindowDimensions } from 'react-native'
import Svg, { Circle, Path, Rect } from 'react-native-svg'
import type { Status } from '../state/views'
import { SIZES } from './tokens'

export type IconName =
  | 'bots'
  | 'branch'
  | 'computer'
  | 'server'
  | 'ticket'
  | 'flow'
  | 'calendar'
  | 'back'
  | 'next'
  | 'settings'
  | 'folder'
  | 'browser'
  | 'file'
  | 'picture'
  | 'play'
  | 'home'
  | 'dm'
  | 'bell'
  | 'more'
  | 'hash'
  | 'compose'
  | 'search'
  | 'book'
  | 'info'

const PATHS: Record<IconName, string[]> = {
  bots: ['M12 4v4', 'M9 13v2', 'M15 13v2'],
  branch: ['M6 4v14h12', 'M6 9h12'],
  computer: ['M12 16v4', 'M8 20h8'],
  server: ['M7 7.500h.01', 'M7 16.500h.01'],
  ticket: ['M8.500 12l2.500 2.500 4.500-5'],
  flow: ['M10 6.500h4a3 3 0 0 1 3 3V14', 'M7 10v4'],
  calendar: ['M4 10h16', 'M8 3v4', 'M16 3v4'],
  browser: ['M3 9h18', 'M6 7h.01', 'M9 7h.01'],
  back: ['M15 5l-7 7 7 7'],
  next: ['M9 5l7 7-7 7'],
  settings: ['M4 8h10', 'M18 8h2', 'M4 16h2', 'M10 16h10'],
  folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  file: ['M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M14 3v5h5'],
  picture: ['M4 17l5-5 4 4 2.500-2.500L20 18'],
  play: ['M10 9l5 3-5 3z'],
  search: ['M15.500 15.500L20 20'],
  home: ['M4 11l8-7 8 7', 'M6 10v9h12v-9'],
  dm: ['M5 5h14v10h-9l-4 4v-4H5z'],
  bell: ['M6 16v-5a6 6 0 0 1 12 0v5l1.500 2h-15z', 'M10 21h4'],
  more: [],
  hash: ['M9 4L7 20', 'M17 4l-2 16', 'M4 9h16', 'M3 15h16'],
  book: ['M12 6v14', 'M12 6c-2-1.500-5-2-8-2v14c3 0 6 .5 8 2 2-1.500 5-2 8-2V4c-3 0-6 .5-8 2z'],
  info: ['M12 11v5', 'M12 8h.01'],
  compose: ['M5 19l1-4L16 5l3 3L9 18z', 'M13 20h6'],
}

export function Icon({ name, color, size = SIZES['size.icon'] }: { name: IconName; color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8}>
      {name === 'bots' && <Rect x={4} y={8} width={16} height={11} rx={2} />}
      {name === 'computer' && <Rect x={3} y={4} width={18} height={12} rx={1.5} />}
      {name === 'server' && (
        <>
          <Rect x={3} y={4} width={18} height={7} rx={1.5} />
          <Rect x={3} y={13} width={18} height={7} rx={1.5} />
        </>
      )}
      {name === 'flow' && (
        <>
          <Rect x={4} y={3} width={6} height={7} rx={1.5} />
          <Rect x={4} y={14} width={6} height={7} rx={1.5} />
          <Rect x={14} y={14} width={6} height={7} rx={1.5} />
        </>
      )}
      {name === 'calendar' && <Rect x={4} y={5} width={16} height={15} rx={2} />}
      {name === 'ticket' && <Rect x={4} y={4} width={16} height={16} rx={2} />}
      {(name === 'picture' || name === 'play' || name === 'browser') && (
        <Rect x={3} y={5} width={18} height={14} rx={2} />
      )}
      {name === 'picture' && <Circle cx={8.5} cy={9.5} r={1.5} />}
      {name === 'info' && <Circle cx={12} cy={12} r={8.5} />}
      {name === 'search' && <Circle cx={10.5} cy={10.5} r={6.5} />}
      {name === 'settings' && <Circle cx={16} cy={8} r={2} />}
      {name === 'settings' && <Circle cx={8} cy={16} r={2} />}
      {name === 'more' && [5, 12, 19].map((x) => <Circle key={x} cx={x} cy={12} r={1.5} fill={color} />)}
      {PATHS[name].map((d) => (
        <Path key={d} d={d} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </Svg>
  )
}

/** 상태의 모양(DESIGN.md status-label). 색만으로 알리지 않는다. on은 채운 원 위의 색이다. */
export function StatusShape({
  status,
  color,
  on,
  still = false,
}: {
  status: Status
  color: string
  on: string
  still?: boolean
}) {
  const size = 14 * Math.max(1, useWindowDimensions().fontScale)
  const shape = (
    <Svg width={size} height={size} viewBox="0 0 14 14" fill="none">
      {status === 'need' && (
        <>
          <Circle cx={7} cy={7} r={7} fill={color} />
          <Path d="M7 3.400v4.400M7 10.300v.1" stroke={on} strokeWidth={1.8} strokeLinecap="round" />
        </>
      )}
      {status === 'work' && (
        <Circle cx={7} cy={7} r={5.5} stroke={color} strokeWidth={2} strokeDasharray="24 11" strokeLinecap="round" />
      )}
      {status === 'done' && <Path d="M2.500 7.500l3 3 6-7" stroke={color} strokeWidth={2} strokeLinecap="round" />}
      {status === 'idle' && <Circle cx={7} cy={7} r={5} stroke={color} strokeWidth={1.8} />}
      {status === 'unknown' && (
        <Path
          d="M4.500 5a2.500 2.500 0 1 1 3.600 2.200c-.7.4-1.100.8-1.100 1.600M7 11.500v.1"
          stroke={color}
          strokeWidth={1.8}
          strokeLinecap="round"
        />
      )}
    </Svg>
  )
  return status === 'work' && !still ? <Spin>{shape}</Spin> : shape
}

/** 도는 고리. 움직임 줄이기를 켜면 멈춘다. */
function Spin({ children }: { children: React.ReactNode }) {
  const [turn] = useState(() => new Animated.Value(0))
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(turn, { toValue: 1, duration: 1200, easing: Easing.linear, useNativeDriver: true }),
    )
    const apply = (reduced: boolean) => {
      loop.stop()
      turn.setValue(0)
      if (!reduced) loop.start()
    }
    void AccessibilityInfo.isReduceMotionEnabled().then(apply)
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', apply)
    return () => {
      sub.remove()
      loop.stop()
    }
  }, [turn])
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] })
  return <Animated.View style={{ transform: [{ rotate }] }}>{children}</Animated.View>
}
