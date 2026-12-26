import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { t } from '../i18n'
import { AskSheet } from './ask-sheet'
import { Choice } from './field'
import { Icon } from './icons'
import { Button, Card } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

/** Filter button in the head. The first item means no filter. Its colors invert while a filter is on. */
export function FilterButton<T extends string>({
  ids,
  names,
  value,
  onChange,
}: {
  ids: readonly T[]
  names: Record<T, string>
  value: T
  onChange(to: T): void
}) {
  const colors = useColors()
  const [open, setOpen] = useState(false)
  const on = value !== ids[0]
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t('filter.title')}, ${names[value]}`}
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({
          width: SIZES['size.touch'],
          minHeight: SIZES['size.touch'],
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: SIZES['radius.tile'],
          backgroundColor: on ? colors.headOn : colors.headField,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <Icon name="filter" size={22} color={on ? colors.headBar : colors.headOn} />
      </Pressable>
      {open && (
        <AskSheet
          title={t('filter.title')}
          onClose={() => setOpen(false)}
          actions={<Button label={t('common.close')} onPress={() => setOpen(false)} />}
        >
          <Card>
            {ids.map((id, i) => (
              <Choice
                key={id}
                first={i === 0}
                label={names[id]}
                on={id === value}
                onPress={() => {
                  onChange(id)
                  setOpen(false)
                }}
              />
            ))}
          </Card>
        </AskSheet>
      )}
    </>
  )
}

/** Line above the list while a filter is on. Clears the filter in place. */
export function FilterNote({ name, onClear }: { name: string; onClear(): void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.3'] }}>
      <Text kind="support" color="muted" style={{ flex: 1 }} accessibilityLiveRegion="polite">
        {t('home.only', { name })}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={onClear}
        style={({ pressed }) => ({
          minHeight: SIZES['size.touch'],
          justifyContent: 'center',
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Text kind="section" color="accentText">
          {t('home.all')}
        </Text>
      </Pressable>
    </View>
  )
}
