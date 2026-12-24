import { Platform, useColorScheme, useWindowDimensions, Text as NativeText, type TextProps } from 'react-native'
import { PALETTES, TYPE, type Palette } from './tokens'

export function useColors(): Palette {
  return useColorScheme() === 'light' ? PALETTES.light : PALETTES.dark
}

/** 글자를 크게 키운 폰. 줄의 상태와 시각을 이름 아래로 내린다. */
export function useLargeText(): boolean {
  return useWindowDimensions().fontScale >= 1.5
}

/** 코드와 자리 이름에 쓰는 고정폭 글꼴. */
export const mono = Platform.select({ ios: 'Menlo', default: 'monospace' })

type Props = TextProps & { kind?: keyof typeof TYPE; color?: keyof Palette; center?: boolean }

export function Text({ kind = 'body', color = 'body', center, style, ...rest }: Props) {
  const colors = useColors()
  return (
    <NativeText
      {...rest}
      style={[
        TYPE[kind],
        { color: colors[color], letterSpacing: 0 },
        kind === 'location' && { fontFamily: mono },
        center && { textAlign: 'center' },
        style,
      ]}
    />
  )
}
