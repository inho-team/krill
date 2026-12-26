import { SKIN_NAMES, SKINS } from '@pitter/protocol'
import { Pressable, useColorScheme, View } from 'react-native'
import { lang, t } from '../i18n'
import { skin } from '../state/skin'
import { Mark } from './field'
import { Card, SectionTitle } from './parts'
import { Text, useColors, useSkin } from './theme'
import { SIZES, SKIN_PALETTES, type Palette } from './tokens'

/** 설정의 스킨. 줄마다 그 스킨의 색을 작은 화면으로 보이고, 누르면 탐색 영역이 바로 바뀐다. */
export function SkinCard() {
  const colors = useColors()
  const picked = useSkin()
  const theme = useColorScheme() === 'light' ? 'light' : 'dark'
  return (
    <View>
      <SectionTitle>{t('skin.title')}</SectionTitle>
      <Card accessibilityRole="radiogroup">
        {SKINS.map((id, i) => (
          <Pressable
            key={id}
            accessibilityRole="radio"
            accessibilityLabel={SKIN_NAMES[id][lang]}
            accessibilityState={{ checked: id === picked }}
            onPress={() => skin.pick(id)}
            style={({ pressed }) => ({
              minHeight: SIZES['size.touch'],
              flexDirection: 'row',
              alignItems: 'center',
              gap: SIZES['space.3'],
              paddingHorizontal: SIZES['space.4'],
              paddingVertical: SIZES['space.2'],
              borderTopWidth: i === 0 ? 0 : 1,
              borderTopColor: colors.lineSubtle,
              backgroundColor: pressed ? colors.control : undefined,
            })}
          >
            <Mark on={id === picked} />
            <Text color="strong" style={{ flex: 1 }}>
              {SKIN_NAMES[id][lang]}
            </Text>
            <Preview colors={SKIN_PALETTES[id][theme]} />
          </Pressable>
        ))}
      </Card>
      <Text kind="support" color="muted" style={{ marginTop: SIZES['space.2'] }}>
        {t('skin.help')}
      </Text>
    </View>
  )
}

/** 머리, 목록, 본문, 단추의 색을 그 자리에 놓은 작은 화면. */
function Preview({ colors }: { colors: Palette }) {
  const line = (color: string, width: number) => (
    <View style={{ height: 3, width, borderRadius: 2, backgroundColor: color }} />
  )
  return (
    <View
      style={{
        width: 72,
        height: 40,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: colors.lineControl,
        backgroundColor: colors.canvas,
        overflow: 'hidden',
      }}
    >
      <View style={{ height: 9, backgroundColor: colors.brandBar }} />
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <View style={{ width: 22, padding: 4, gap: 4, backgroundColor: colors.brandSide }}>
          {line(colors.brandInk, 13)}
          {line(colors.brandMuted, 9)}
        </View>
        <View style={{ flex: 1, padding: 4, gap: 4 }}>
          {line(colors.strong, 26)}
          {line(colors.accentText, 14)}
        </View>
        <View
          style={{
            position: 'absolute',
            right: 4,
            bottom: 4,
            width: 14,
            height: 8,
            borderRadius: 3,
            backgroundColor: colors.accentFill,
          }}
        />
      </View>
    </View>
  )
}
