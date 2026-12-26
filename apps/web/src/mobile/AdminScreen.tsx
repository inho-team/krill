import type { HostSummary } from '@pitter/protocol'
import { useState } from 'react'
import { AdminGate } from '../admin/AdminGate.js'
import type { PitterStore } from '../api/store.js'
import { AddHostDialog } from '../chrome/AddHostDialog.js'
import { RemotePanel } from '../chrome/RemotePanel.js'
import { useI18n } from '../i18n/index.js'
import { DaemonsPanel } from '../settings/DaemonsPanel.js'
import { BackIcon } from '../theme/icons.js'
import { IconButton } from './parts.js'

export type AdminKind = 'hosts' | 'remote'

type Props = {
  store: PitterStore
  hosts: HostSummary[]
  kind: AdminKind
  /** true for a narrowed Mac window. Used without the lock, and also shows the section for setting the PIN. */
  local: boolean
  onBack(): void
}

/** Opens the desktop's device management and phone access full screen on the phone. The features are not built twice. */
export function AdminScreen({ store, hosts, kind, local, onBack }: Props) {
  const { t } = useI18n()
  const [adding, setAdding] = useState(false)
  const { client } = store
  return (
    <div
      data-touch
      data-admin
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 37,
        background: 'var(--bg)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '12px 8px 8px' }}>
        <IconButton label={t('mobile.back')} onClick={onBack}>
          <BackIcon size={20} />
        </IconButton>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>{t(`mobile.admin.${kind}`)}</h1>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '4px 16px 24px' }}>
        {kind === 'hosts' ? (
          <DaemonsPanel hosts={hosts} local={local} client={client} onConnectRemote={() => setAdding(true)} />
        ) : (
          <AdminGate unlock={client.unlock} local={local}>
            <RemotePanel client={client} local={local} />
          </AdminGate>
        )}
      </div>
      {adding && (
        <AddHostDialog
          hasLocal={hosts.some((h) => h.isLocal)}
          onClose={() => setAdding(false)}
          onAdd={(name, code) => store.addHost(name, code)}
          onConnectLocal={() => store.addLocalHost(t('host.thisMac'))}
        />
      )}
    </div>
  )
}
