import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { botsView, type BotSection } from '../../src/state/views'
import { BotLine, Note, Screen, SectionTitle, SettingsButton, Waiting } from '../../src/ui/parts'
import { useNow } from '../../src/ui/use-now'

const titleOf = (s: BotSection) =>
  s.kind === 'team' ? (s.name ?? '') : t(s.kind === 'loose' ? 'bots.loose' : 'bots.teamless')

export default function Bots() {
  const { lists } = useConnection()
  const now = useNow()
  const view = botsView(lists)
  return (
    <Screen title={t('tab.bots')} linked={!!lists.teams} action={<SettingsButton />}>
      {!lists.teams ? (
        <Waiting />
      ) : (
        <>
          {view.assistant && <BotLine row={{ ...view.assistant, name: t('bots.assistant') }} now={now} />}
          {view.sections.length === 0 && <Note title={t('bots.emptyTitle')}>{t('bots.emptyHelp')}</Note>}
          {view.sections.map((s) => [
            <SectionTitle key={`${s.key}-title`}>{titleOf(s)}</SectionTitle>,
            ...s.rows.map((r) => <BotLine key={r.key} row={r} now={now} />),
          ])}
        </>
      )}
    </Screen>
  )
}
