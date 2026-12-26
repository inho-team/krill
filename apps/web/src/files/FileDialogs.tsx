import type {
  Connection,
  RemoteEntry,
  RemoveCount,
  TransferCheck,
  TransferCreate,
  TransferPlan,
} from '@pitter/protocol'
import type { RemoteFilesClient } from '../api/remote-files.js'
import type { FilesTab, PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { ConflictDialog, ModeDialog, NameDialog, RemoveDialog } from './dialogs.js'
import { childOf, isFolder } from './listing.js'

export type Dialog =
  | { kind: 'conflict'; q: TransferCheck; plan: TransferPlan }
  | { kind: 'folder' }
  | { kind: 'rename'; entry: RemoteEntry }
  | { kind: 'mode'; entry: RemoteEntry; mode: number }
  | { kind: 'remove'; paths: string[]; count: RemoveCount }

/** The dialogs of the file screen, shown one at a time. */
export function FileDialogs(p: {
  store: PitterStore
  tab: FilesTab
  server: Connection | undefined
  dialog: Dialog
  /** The server folder being viewed. */
  at: string | undefined
  onClose(): void
  onTransfer(q: TransferCreate): Promise<void>
  onChanged(): Promise<void>
}) {
  const { t } = useI18n()
  const { dialog, onClose, at = '/' } = p
  const id = p.tab.connectionId
  const production = p.server?.production === true
  const change = async (run: (files: RemoteFilesClient) => Promise<void>) => {
    await p.store.withFiles(id, run)
    await p.onChanged()
  }
  if (dialog.kind === 'conflict')
    return (
      <ConflictDialog
        plan={dialog.plan}
        direction={dialog.q.direction}
        production={production}
        onClose={onClose}
        onStart={(choice) => p.onTransfer({ ...dialog.q, ...choice })}
      />
    )
  if (dialog.kind === 'remove')
    return (
      <RemoveDialog
        server={p.server?.name ?? p.tab.title}
        production={production}
        paths={dialog.paths}
        count={dialog.count}
        onClose={onClose}
        onRemove={(confirm) => change((files) => files.remove(id, dialog.paths, confirm))}
      />
    )
  if (dialog.kind === 'folder')
    return (
      <NameDialog
        title={t('rf.newFolder')}
        action={t('rf.create')}
        name=""
        onClose={onClose}
        onSave={(name) => change((files) => files.createFolder(id, childOf(at, name)))}
      />
    )
  const from = childOf(at, dialog.entry.name)
  if (dialog.kind === 'rename')
    return (
      <NameDialog
        title={t('rf.rename')}
        action={t('rf.renameDo')}
        name={dialog.entry.name}
        folder={isFolder(dialog.entry)}
        onClose={onClose}
        onSave={(name) => change((files) => files.rename(id, from, childOf(at, name)))}
      />
    )
  return (
    <ModeDialog
      name={dialog.entry.name}
      mode={dialog.mode}
      onClose={onClose}
      onSave={(mode) => change((files) => files.chmod(id, from, mode))}
    />
  )
}
