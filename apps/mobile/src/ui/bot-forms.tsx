import { MEMBER_COLORS, TEAM_COLORS, type Team } from '@pitter/protocol'
import type { ReactNode } from 'react'
import { View } from 'react-native'
import { RequestFailed } from '../connection/api'
import { t } from '../i18n'
import { Button, Card } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'

/** Screen colors for team colors (the same family as the Bot color swatches). */
export const TEAM_CSS: Record<Team['color'], string> = {
  purple: '#8455C9',
  blue: '#4B76D1',
  green: '#348F63',
  orange: '#D0694A',
}
export const TEAM_SWATCHES = TEAM_COLORS.map((id) => ({ id, css: TEAM_CSS[id] }))
export const BOT_SWATCHES = MEMBER_COLORS.map((id) => ({ id: id as string, css: id as string }))

/** Why saving or deleting failed. */
export function saveProblem(e: unknown): string {
  if (!(e instanceof RequestFailed)) throw e
  if (e.reason === 'unreachable') return t('bot.offline')
  return t('bot.failed', { detail: e.detail ?? '' }).trim()
}

/** A card that asks once more before deleting. */
export function RemoveCard({
  title,
  body,
  busy,
  disabled,
  confirm,
  onCancel,
  onRemove,
}: {
  title: string
  body: string
  busy: boolean
  disabled: boolean
  /** The name of the action, if it is not a delete. */
  confirm?: string
  onCancel(): void
  onRemove(): void
}) {
  return (
    <Card style={{ padding: SIZES['space.4'], gap: SIZES['space.3'] }}>
      <Text kind="row-title" color="strong" accessibilityRole="header">
        {title}
      </Text>
      <Text kind="support" color={confirm ? 'muted' : 'need'}>
        {body}
      </Text>
      <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
        <View style={{ flex: 1 }}>
          <Button label={t('changes.cancel')} onPress={onCancel} />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            kind={confirm ? 'primary' : 'danger'}
            label={confirm ?? t('bot.remove')}
            busy={busy}
            disabled={disabled}
            onPress={onRemove}
          />
        </View>
      </View>
    </Card>
  )
}

/** A labeled group of choices. */
export function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      <Text kind="section">{label}</Text>
      {children}
    </View>
  )
}
