import { Platform, useColorScheme, useWindowDimensions, Text as NativeText, type TextProps } from 'react-native'
import { useSyncExternalStore } from 'react'
import { skin } from '../state/skin'
import { SKIN_PALETTES, TYPE, type Palette } from './tokens'

/** 이 폰에서 고른 스킨. */
export const useSkin = () => useSyncExternalStore(skin.subscribe, skin.get)

/** 고른 스킨의 색. 밝기는 폰의 설정을 따른다. */
export function useColors(): Palette {
  return SKIN_PALETTES[useSkin()][useColorScheme() === 'light' ? 'light' : 'dark']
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
      // Without this iOS breaks Korean lines in the middle of a word.
      lineBreakStrategyIOS="hangul-word"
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
