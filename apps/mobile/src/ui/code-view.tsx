import { memo, type ReactElement, type Ref } from 'react'
import { FlatList, Pressable, ScrollView, Text as NativeText, View } from 'react-native'
import { t } from '../i18n'
import type { Lines } from '../state/files'
import type { Span, Tone } from '../state/highlight'
import { EDGE } from './parts'
import { mono, useColors } from './theme'
import type { Palette } from './tokens'

const TONES: Record<Tone, keyof Palette> = {
  keyword: 'codeKeyword',
  string: 'codeString',
  number: 'codeNumber',
  call: 'codeCall',
  comment: 'codeComment',
}
/** The width of one monospace character (a multiple of the font size). Generous, because line ends are cut off if it is too small. */
const CHAR = 0.61
export const lineHeightOf = (fontSize: number) => Math.round(fontSize * 1.54)

export type CodeList = FlatList<Span[]>

/**
 * Code and text (code-view in DESIGN.md). Tapping a line selects it.
 * Without wrap, long lines scroll sideways, and since all lines have the same height it can jump straight to a distant one.
 */
export function CodeView({
  shown,
  units,
  fontSize,
  wrap,
  picked,
  onPick,
  onEnd,
  footer,
  listRef,
}: {
  shown: Span[][]
  units: number
  fontSize: number
  wrap: boolean
  picked: Lines | undefined
  onPick(n: number): void
  onEnd(): void
  footer?: ReactElement
  listRef?: Ref<CodeList>
}) {
  const height = lineHeightOf(fontSize)
  const gutter = Math.ceil(String(shown.length).length * fontSize * CHAR) + EDGE
  const list = (
    <FlatList
      ref={listRef}
      data={shown}
      extraData={picked}
      keyExtractor={(_line, i) => String(i)}
      renderItem={({ item, index }) => (
        <Line
          n={index + 1}
          spans={item}
          on={picked !== undefined && index + 1 >= picked.from && index + 1 <= picked.to}
          {...{ fontSize, height, gutter, wrap, onPick }}
        />
      )}
      {...(wrap ? {} : { getItemLayout: (_d, index) => ({ length: height, offset: height * index, index }) })}
      // When going to a distant line without known line heights, go to the estimated place first and then find it again.
      onScrollToIndexFailed={() => undefined}
      onEndReached={onEnd}
      onEndReachedThreshold={2}
      initialNumToRender={60}
      maxToRenderPerBatch={60}
      windowSize={11}
      {...(footer ? { ListFooterComponent: footer } : {})}
      contentContainerStyle={{ paddingVertical: EDGE / 2 }}
    />
  )
  if (wrap) return list
  return (
    <ScrollView horizontal bounces={false} contentContainerStyle={{ flexGrow: 1 }}>
      <View style={{ flexGrow: 1, width: gutter + EDGE * 2 + Math.ceil(units * fontSize * CHAR) }}>{list}</View>
    </ScrollView>
  )
}

const Line = memo(function Line({
  n,
  spans,
  on,
  fontSize,
  height,
  gutter,
  wrap,
  onPick,
}: {
  n: number
  spans: Span[]
  on: boolean
  fontSize: number
  height: number
  gutter: number
  wrap: boolean
  onPick(n: number): void
}) {
  const colors = useColors()
  const type = { fontFamily: mono, fontSize, lineHeight: height, letterSpacing: 0 }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={`${t('file.line', { n })}, ${spans.map((s) => s.text).join('')}`}
      onPress={() => onPick(n)}
      style={{ flexDirection: 'row', minHeight: height, backgroundColor: on ? colors.control : 'transparent' }}
    >
      <NativeText
        allowFontScaling={false}
        style={[type, { width: gutter, textAlign: 'right', color: on ? colors.accentText : colors.muted }]}
      >
        {n}
      </NativeText>
      <NativeText
        allowFontScaling={false}
        {...(wrap ? {} : { numberOfLines: 1 })}
        style={[type, { color: colors.body, paddingHorizontal: EDGE }, wrap && { flex: 1 }]}
      >
        {spans.map((s, i) =>
          s.tone ? (
            <NativeText key={i} style={{ color: colors[TONES[s.tone]] }}>
              {s.text}
            </NativeText>
          ) : (
            s.text
          ),
        )}
      </NativeText>
    </Pressable>
  )
})
