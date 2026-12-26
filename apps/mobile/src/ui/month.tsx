import { Pressable, View } from 'react-native'
import { lang, t } from '../i18n'
import { jumpMonth, monthDays } from '../state/schedule'
import { IconButton } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

/** Date text must be read and written in UTC, or it shifts by a day. */
export const dateText = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(day).toLocaleDateString(lang === 'ko' ? 'ko-KR' : 'en-US', { ...options, timeZone: 'UTC' })
export const fullDate = (day: string) => dateText(day, { month: 'long', day: 'numeric', weekday: 'short' })

/** The earliest month the server accepts. */
const FIRST = '1000-01-01'

/** A one-month calendar. With dots, marks a dot on each day. */
export function Month({
  day,
  today,
  dots,
  onPick,
}: {
  day: string
  today: string
  dots?: (day: string) => { color: string; name: string }[]
  onPick(day: string): void
}) {
  const colors = useColors()
  const days = monthDays(day)
  const before = jumpMonth(day, -1)
  return (
    <View style={{ gap: SIZES['space.1'] }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text kind="row-title" color="strong" style={{ flex: 1 }} accessibilityLiveRegion="polite">
          {dateText(day, { year: 'numeric', month: 'long' })}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => onPick(today)}
          style={{ minHeight: SIZES['size.touch'], justifyContent: 'center', paddingHorizontal: SIZES['space.3'] }}
        >
          <Text kind="section" color="accentText">
            {t('cal.today')}
          </Text>
        </Pressable>
        <IconButton name="back" label={t('cal.prev')} disabled={before < FIRST} onPress={() => onPick(before)} />
        <IconButton name="next" label={t('cal.next')} onPress={() => onPick(jumpMonth(day, 1))} />
      </View>
      <View
        style={{ flexDirection: 'row' }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {days.slice(0, 7).map((d) => (
          <Text key={d} kind="caption" color="muted" center allowFontScaling={false} style={{ flex: 1 }}>
            {dateText(d, { weekday: 'short' })}
          </Text>
        ))}
      </View>
      {[0, 7, 14, 21, 28, 35].map((at) => (
        <View key={at} style={{ flexDirection: 'row' }}>
          {days.slice(at, at + 7).map((d) => {
            const on = d === day
            const marks = dots?.(d) ?? []
            const outside = d.slice(0, 7) !== day.slice(0, 7)
            return (
              <Pressable
                key={d}
                accessibilityRole="button"
                accessibilityLabel={[fullDate(d), d === today && t('cal.today'), ...marks.map((m) => m.name)]
                  .filter(Boolean)
                  .join(', ')}
                accessibilityState={{ selected: on }}
                onPress={() => onPick(d)}
                style={({ pressed }) => ({
                  flex: 1,
                  height: SIZES['size.touch'],
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 2,
                  borderRadius: SIZES['radius.control'],
                  borderWidth: d === today ? 1 : 0,
                  borderColor: colors.accentText,
                  backgroundColor: on ? colors.accentFill : pressed ? colors.control : undefined,
                })}
              >
                <Text allowFontScaling={false} color={on ? 'accentOn' : outside ? 'muted' : 'strong'}>
                  {Number(d.slice(-2))}
                </Text>
                <View style={{ flexDirection: 'row', gap: 3, height: 6 }}>
                  {marks.map((m) => (
                    <View
                      key={m.name}
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: 3,
                        backgroundColor: on ? colors.accentOn : m.color,
                      }}
                    />
                  ))}
                </View>
              </Pressable>
            )
          })}
        </View>
      ))}
    </View>
  )
}
