import type { ConnectionsSnapshot } from '@pitter/protocol'
import { useMemo } from 'react'
import { connectionIdOf, isSshHost } from '../../../web/src/api/terminal-id'
import { connections, type Connections } from '../connection/connections'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { unlock } from '../state/admin'
import { connectionProblem } from '../state/connections'
import { useReading } from './use-reading'

/** 연결 요청. 등록이 풀리면 없다. */
export function useConnectionsApi(): Connections | undefined {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => (c ? connections(fetch, c) : undefined), [c])
}

/** 저장한 서버와 열린 터미널. on이 false면 읽지 않는다. */
export function useConnections(on = true) {
  const api = useConnectionsApi()
  return useReading<Connections, ConnectionsSnapshot>(
    'all',
    on ? api : undefined,
    // 잠금을 풀어 두었으면 운영 서버의 터미널도 받는다.
    (x) => x.snapshot(unlock.token()),
    'connections.changed',
    (e) => connectionProblem(t, e),
  )
}

/** 이 터미널이 붙은 서버. SSH 터미널이 아니거나 아직 읽지 못했으면 undefined다. */
export function useServerOf(hostId: string) {
  const ssh = isSshHost(hostId)
  const { data } = useConnections(ssh)
  return ssh ? data?.connections.find((c) => c.id === connectionIdOf(hostId)) : undefined
}

/** 화면 머리에 늘 보일 서버와 자리. 운영 서버면 그것부터 적는다. */
export function useServerSubtitle(id: string, path?: string): string {
  const { data } = useConnections()
  const c = data?.connections.find((x) => x.id === id)
  return [c?.production && t('ssh.productionShort'), c?.name, path].filter(Boolean).join(' · ')
}
