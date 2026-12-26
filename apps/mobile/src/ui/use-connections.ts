import type { ConnectionsSnapshot } from '@pitter/protocol'
import { useMemo } from 'react'
import { connectionIdOf, isSshHost } from '../../../web/src/api/terminal-id'
import { connections, type Connections } from '../connection/connections'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { unlock } from '../state/admin'
import { connectionProblem } from '../state/connections'
import { useReading } from './use-reading'

/** Connection requests. Absent if the registration was removed. */
export function useConnectionsApi(): Connections | undefined {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => (c ? connections(fetch, c) : undefined), [c])
}

/** Saved servers and open terminals. If on is false, they are not read. */
export function useConnections(on = true) {
  const api = useConnectionsApi()
  return useReading<Connections, ConnectionsSnapshot>(
    'all',
    on ? api : undefined,
    // With the lock open, also get the terminals of production servers.
    (x) => x.snapshot(unlock.token()),
    'connections.changed',
    (e) => connectionProblem(t, e),
  )
}

/** The server this terminal is connected to. undefined if it is not an SSH terminal or has not been read yet. */
export function useServerOf(hostId: string) {
  const ssh = isSshHost(hostId)
  const { data } = useConnections(ssh)
  return ssh ? data?.connections.find((c) => c.id === connectionIdOf(hostId)) : undefined
}

/** The server and location always shown in the screen header. For a production server, that comes first. */
export function useServerSubtitle(id: string, path?: string): string {
  const { data } = useConnections()
  const c = data?.connections.find((x) => x.id === id)
  return [c?.production && t('ssh.productionShort'), c?.name, path].filter(Boolean).join(' · ')
}
