import { useEffect, useState } from 'react'
import { AccessibilityInfo, Animated, Easing, useWindowDimensions } from 'react-native'
import Svg, { Circle, Path } from 'react-native-svg'
import type { Status } from '../state/views'
import { useColors } from './theme'
import { SIZES } from './tokens'

const ring = (x: number, y: number, r: number) =>
  `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`
const box = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`

const PATHS = {
  bots: [box(4, 8, 16, 11, 2), 'M12 4v4', 'M9 13v2', 'M15 13v2'],
  branch: [
    ring(7, 5.5, 2.2),
    ring(7, 18.5, 2.2),
    ring(17, 8.5, 2.2),
    'M7 7.700v8.600',
    'M17 10.700c0 3.300-3 4.300-6 4.600-2.200.2-4 .7-4 1',
  ],
  computer: [box(3, 4, 18, 12, 1.5), 'M12 16v4', 'M8 20h8'],
  server: [box(3, 4, 18, 7, 1.5), box(3, 13, 18, 7, 1.5), 'M7 7.500h.01', 'M7 16.500h.01'],
  ticket: [box(4, 4, 16, 16, 4), 'M8.500 12.200l2.500 2.500 4.700-5.200'],
  flow: [box(3.5, 3.5, 7, 7, 2), box(13.5, 13.5, 7, 7, 2), 'M10.500 7H14a3 3 0 0 1 3 3v3.500'],
  calendar: [box(4, 5, 16, 15.5, 3.5), 'M4 10h16', 'M8.500 3v4', 'M15.500 3v4'],
  browser: [box(3, 5, 18, 14, 2), 'M3 9h18', 'M6 7h.01', 'M9 7h.01'],
  back: ['M15 4.500L7.500 12l7.500 7.500'],
  next: ['M9.500 6l6 6-6 6'],
  down: ['M6 9.500l6 6 6-6'],
  settings: [ring(16, 8, 2), ring(8, 16, 2), 'M4 8h10', 'M18 8h2', 'M4 16h2', 'M10 16h10'],
  folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  file: ['M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M14 3v5h5'],
  picture: [box(3, 5, 18, 14, 2), ring(8.5, 9.5, 1.5), 'M4 17l5-5 4 4 2.500-2.500L20 18'],
  play: [box(3, 5, 18, 14, 2), 'M10 9l5 3-5 3z'],
  search: [ring(10.5, 10.5, 6.5), 'M15.500 15.500l5 5'],
  filter: ['M4 7h16', 'M7 12h10', 'M10 17h4'],
  home: ['M4 10.800L12 4l8 6.800V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z'],
  dm: [
    'M9.500 16.500H7L3.500 20V8A3.500 3.500 0 0 1 7 4.500h7A3.500 3.500 0 0 1 17.500 8',
    'M12.500 11h5a3 3 0 0 1 3 3v6.500L17.700 18h-5.200a3 3 0 0 1-3-3v-1a3 3 0 0 1 3-3z',
  ],
  bell: ['M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15z', 'M10 21h4'],
  more: [ring(5, 12, 1.5), ring(12, 12, 1.5), ring(19, 12, 1.5)],
  hash: ['M9.500 4L7.500 20', 'M16.500 4l-2 16', 'M4.500 9h16', 'M3.500 15h16'],
  book: ['M12 6v14', 'M12 6c-2-1.500-5-2-8-2v14c3 0 6 .5 8 2 2-1.500 5-2 8-2V4c-3 0-6 .5-8 2z'],
  info: [ring(12, 12, 8.5), 'M12 11v5', 'M12 8h.01'],
  compose: [
    'M12 5H7a3 3 0 0 0-3 3v9a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3v-5',
    'M9.500 14.500l.7-3.200 7.600-7.600a1.600 1.600 0 0 1 2.500 2.500l-7.600 7.600z',
  ],
  running: ['M12 3.500a8.500 8.500 0 1 0 8.500 8.500', 'M12 7.500V12l3 2'],
  at: [ring(12, 12, 3.7), 'M15.700 8.300v4.900a2.400 2.400 0 0 0 4.800 0V12a8.500 8.500 0 1 0-3.400 6.800'],
  slash: [box(4, 4, 16, 16, 4), 'M14 8l-4 8'],
  send: ['M4.500 5L20 12 4.500 19l2-7z', 'M6.500 12H13'],
  question: [
    'M20 11.500a7.500 7.500 0 0 1-7.500 7.500h-8l1.700-3A7.500 7.500 0 1 1 20 11.500z',
    'M10.300 9.700a2.200 2.200 0 1 1 3 2.100c-.6.300-.8.6-.8 1.200',
    'M12.500 15.300v.1',
  ],
  shield: ['M12 3.500L19 6v6c0 4.500-3 7.300-7 8.500-4-1.200-7-4-7-8.500V6z'],
  plus: ['M12 5v14', 'M5 12h14'],
} satisfies Record<string, string[]>
export type IconName = keyof typeof PATHS

/** `solid` fills the shape. Its value is the background color, used to separate overlapping shapes. */
export function Icon({
  name,
  color,
  size = SIZES['size.icon'],
  solid,
}: {
  name: IconName
  color: string
  size?: number
  solid?: string | undefined
}) {
  const cut = solid !== undefined && name === 'dm'
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={solid !== undefined || name === 'more' ? color : 'none'}
      stroke={cut ? solid : color}
      strokeWidth={cut ? 1.3 : 1.8}
    >
      {PATHS[name].map((d) => (
        <Path key={d} d={d} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </Svg>
  )
}

/** The glasses of the logo. Placed on a navy tile. */
export function Logo({ height }: { height: number }) {
  return (
    <Svg width={(height * 3) / 4} height={height} viewBox="0 0 384 512">
      <Path
        d="M108 195.500A84 86.500 0 0 0 201.420 281.450 146.900 146.900 0 0 0 358.290 98.030 192 196 0 0 1 108 372.250Z"
        fill="#fff4e6"
      />
      <Path
        d="M0 507V196A192 196 0 0 1 358.290 98.030 146.900 146.900 0 0 1 201.420 281.450 84 86.500 0 1 0 108 195.500V416C108 470 76.500 512 14.500 512H5Q0 512 0 507Z"
        fill="#f07454"
      />
    </Svg>
  )
}

const GLYPH = {
  need: 'M6 2.900v3.600M6 9v.1',
  done: 'M3.300 6.300l1.900 1.900 3.600-4.200',
  work: 'M9.300 6A3.300 3.300 0 1 1 6 2.700',
  unknown: 'M4.500 4.700a1.600 1.600 0 1 1 2.200 1.500c-.5.2-.7.5-.7.9M6 9v.1',
}

/** Status at the bottom right of a face (DESIGN.md face-badge). `ring` is the color behind the face. */
export function StatusBadge({ status, ring: around, size }: { status: Status; ring: string; size: number }) {
  const colors = useColors()
  const fill = {
    need: colors.badgeFill,
    work: colors.badgeWork,
    done: colors.badgeDone,
    idle: around,
    unknown: colors.muted,
  }[status]
  return (
    <Svg
      width={size}
      height={size}
      viewBox="-2 -2 16 16"
      fill="none"
      style={{ position: 'absolute', right: -size * 0.36, bottom: -size * 0.36 }}
    >
      <Circle cx={6} cy={6} r={8} fill={around} />
      <Circle cx={6} cy={6} r={status === 'idle' ? 4.4 : 6} fill={fill} />
      {status === 'idle' ? (
        <Circle cx={6} cy={6} r={4.4} stroke={colors.muted} strokeWidth={1.8} />
      ) : (
        <Path
          d={GLYPH[status]}
          stroke={status === 'unknown' ? around : colors.badgeOn}
          strokeWidth={1.7}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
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
