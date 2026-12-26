import { View } from 'react-native'
import { t } from '../../src/i18n'
import { isOpen } from '../../src/state/layout'
import { useGo, useOpened } from '../../src/ui/columns'
import { MeButton } from '../../src/ui/head'
import { Icon, type IconName } from '../../src/ui/icons'
import { Card, Row, Screen } from '../../src/ui/parts'
import { Text, useColors } from '../../src/ui/theme'

const ITEMS: {
  icon: IconName
  title:
    | 'tab.spaces'
    | 'tab.computers'
    | 'browser.title'
    | 'tab.tickets'
    | 'flow.title'
    | 'cal.title'
    | 'knowledge.title'
    | 'ssh.title'
    | 'common.settings'
  help:
    | 'more.spaces'
    | 'more.computers'
    | 'more.browser'
    | 'more.tickets'
    | 'more.workflows'
    | 'more.schedule'
    | 'more.knowledge'
    | 'more.connections'
    | 'more.settings'
  path:
    | '/spaces'
    | '/computers'
    | '/connections'
    | '/browsers'
    | '/tickets'
    | '/workflows'
    | '/schedule'
    | '/knowledge'
    | '/settings'
}[] = [
  { icon: 'branch', title: 'tab.spaces', help: 'more.spaces', path: '/spaces' },
  { icon: 'computer', title: 'tab.computers', help: 'more.computers', path: '/computers' },
  { icon: 'server', title: 'ssh.title', help: 'more.connections', path: '/connections' },
  { icon: 'browser', title: 'browser.title', help: 'more.browser', path: '/browsers' },
  { icon: 'ticket', title: 'tab.tickets', help: 'more.tickets', path: '/tickets' },
  { icon: 'flow', title: 'flow.title', help: 'more.workflows', path: '/workflows' },
  { icon: 'calendar', title: 'cal.title', help: 'more.schedule', path: '/schedule' },
  { icon: 'book', title: 'knowledge.title', help: 'more.knowledge', path: '/knowledge' },
  { icon: 'settings', title: 'common.settings', help: 'more.settings', path: '/settings' },
]

/** 홈, DM, 활동에 없는 화면으로 간다. */
export default function More() {
  const colors = useColors()
  const go = useGo()
  const opened = useOpened()
  return (
    <Screen brand title={t('tab.more')} action={<MeButton />}>
      <Card>
        {ITEMS.map((x, i) => (
          <Row
            key={x.path}
            first={i === 0}
            on={isOpen(opened, x.path.slice(1))}
            label={`${t(x.title)}, ${t(x.help)}`}
            onPress={() => go(x.path)}
          >
            <Icon name={x.icon} color={colors.muted} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text kind="row-title" color="strong">
                {t(x.title)}
              </Text>
              <Text kind="caption" color="muted">
                {t(x.help)}
              </Text>
            </View>
          </Row>
        ))}
      </Card>
    </Screen>
  )
}
