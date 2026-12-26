import type { Connection, RemoteEntry, Transfer, TransferCheck, TransferCreate } from '@pitter/protocol'
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { sessionToken } from '../api/client.js'
import { usePitter, type FilesTab, type PitterStore } from '../api/store.js'
import { ContextMenu } from '../chrome/ContextMenu.js'
import type { MenuItem } from '../chrome/tab-menu.js'
import { useI18n } from '../i18n/index.js'
import '../connections/connections.css'
import { FileDialogs, type Dialog } from './FileDialogs.js'
import { useFailureText } from './failure.js'
import './files.css'
import { FolderSide } from './FolderSide.js'
import { childOf, isFile, type Side } from './listing.js'
import { TransferList } from './TransferList.js'
import { useFolder } from './use-folder.js'

const osPath = window.pitter?.filePath
const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files')

/** 저장한 서버의 파일. 왼쪽은 Pitter가 켜진 컴퓨터, 오른쪽은 서버다. */
export function FilesPane({ store, tab }: { store: PitterStore; tab: FilesTab }) {
  const { t } = useI18n()
  const failure = useFailureText()
  const { connectionId: id } = tab
  const server = usePitter(store, (s) => s.ssh.connections.find((c) => c.id === id))
  const name = server?.name ?? tab.title
  const transfers = usePitter(store, (s) => s.transfers)
  const mine = useMemo(() => transfers.filter((x) => x.connectionId === id), [transfers, id])
  const [dialog, setDialog] = useState<Dialog>()
  const [menu, setMenu] = useState<{ items: MenuItem[]; x: number; y: number; keyboard: boolean }>()
  const dragged = useRef<{ side: Side; paths: string[] }>(undefined)

  const local = useFolder(useCallback((path?: string) => store.client.remoteFiles.local(path), [store]))
  const remote = useFolder(
    useCallback(
      async (path?: string) => {
        if (path !== undefined) return store.withFiles(id, (files) => files.list(id, path))
        const opened = await store.openFiles(id)
        if (!opened) throw new Error(t('rf.notOpened'))
        return store.client.remoteFiles.list(id, opened.home)
      },
      [store, id, t],
    ),
  )
  useEffect(() => void store.watchTransfers(), [store])

  useReloadWhenDone(mine, local.reload, remote.reload)

  const report = (e: unknown) => !isDeclined(e) && store.notify(new Error(failure(e)))
  const attempt = (run: () => Promise<void>) => void run().catch(report)

  const create = async (q: TransferCreate) => {
    await store.withFiles(id, (files) => files.createTransfer(q))
    await store.watchTransfers()
  }
  /** 먼저 세어 보고, 겹치는 이름이 있으면 한 번에 묻는다. */
  const transfer = (from: Side, paths: string[], into?: string) => {
    const target = (from === 'local' ? remote : local).listing?.path
    if (!target || !paths.length) return
    const q: TransferCheck = {
      connectionId: id,
      direction: from === 'local' ? 'up' : 'down',
      from: paths,
      to: into === undefined ? target : childOf(target, into),
    }
    attempt(async () => {
      const plan = await store.withFiles(id, (files) => files.checkTransfer(q))
      if (plan.conflicts) setDialog({ kind: 'conflict', q, plan })
      else await create(q)
    })
  }
  const pathsOf = (side: Side, picked: RemoteEntry[]) => {
    const at = (side === 'local' ? local : remote).listing?.path
    return at ? picked.map((e) => childOf(at, e.name)) : []
  }
  const askRemove = (picked: RemoteEntry[]) =>
    attempt(async () => {
      const paths = pathsOf('remote', picked)
      const count = await store.withFiles(id, (files) => files.countRemoval(id, paths))
      setDialog({ kind: 'remove', paths, count })
    })

  const localActions = (picked: RemoteEntry[]): MenuItem[] =>
    picked.length
      ? [{ label: t('rf.upload'), disabled: !remote.listing, run: () => transfer('local', pathsOf('local', picked)) }]
      : []
  const remoteActions = (picked: RemoteEntry[]): MenuItem[] => {
    const [first] = picked
    const create = { label: t('rf.newFolder'), run: () => setDialog({ kind: 'folder' }) }
    if (!first) return remote.listing ? [create] : []
    const single = picked.length === 1
    return [
      ...(single && isFile(first) ? [{ label: t('rf.edit'), run: () => openText(first) }] : []),
      { label: t('rf.download'), disabled: !local.listing, run: () => transfer('remote', pathsOf('remote', picked)) },
      { ...create, line: true },
      ...(single ? [{ label: t('rf.rename'), run: () => setDialog({ kind: 'rename', entry: first }) }] : []),
      // 링크의 권한을 바꾸면 가리키는 파일의 권한이 바뀐다.
      ...(single && first.mode !== undefined && (first.kind === 'file' || first.kind === 'dir')
        ? [{ label: t('rf.mode'), run: () => setDialog({ kind: 'mode', entry: first, mode: first.mode! }) }]
        : []),
      { label: t('rf.remove'), danger: true, line: true, run: () => askRemove(picked) },
    ]
  }
  const openText = (e: RemoteEntry) => {
    if (isFile(e) && remote.listing) store.openRemoteFile(id, childOf(remote.listing.path, e.name))
  }
  const drop = (side: Side) => ({
    onDrag: (picked: RemoteEntry[] | undefined) => {
      dragged.current = picked && { side, paths: pathsOf(side, picked) }
    },
    accepts: (e: DragEvent) =>
      dragged.current ? dragged.current.side !== side : side === 'remote' && !!osPath && hasFiles(e),
    onDrop: (e: DragEvent, into?: string) => {
      const held = dragged.current
      if (held) return transfer(held.side, held.paths, into)
      // 다른 앱에서 끌어온 것 가운데 이 컴퓨터에 파일이 없는 것은 뺀다.
      transfer('local', [...e.dataTransfer.files].map((f) => osPath?.(f) ?? '').filter(Boolean), into)
    },
  })
  const showMenu = (items: MenuItem[], x: number, y: number, keyboard: boolean) => setMenu({ items, x, y, keyboard })
  // 다른 기기에서 보면 왼쪽은 보고 있는 기기가 아니다.
  const here = t(sessionToken() ? 'rf.thisComputer' : 'rf.hostComputer')

  return (
    <div className="rf" data-files={id}>
      <div className="rf-sides">
        <FolderSide
          side="local"
          label={here}
          title={<span className="rf-server">{here}</span>}
          folder={local}
          actions={localActions}
          tools={(picked) => (
            <button
              className="rf-button"
              disabled={!picked.length || !remote.listing}
              onClick={() => transfer('local', pathsOf('local', picked))}
            >
              {t('rf.upload')}
            </button>
          )}
          onOpen={() => {}}
          onMenu={showMenu}
          {...drop('local')}
        />
        <FolderSide
          side="remote"
          label={t('rf.server', { name })}
          title={<ServerTitle server={server} name={name} />}
          folder={remote}
          actions={remoteActions}
          tools={(picked) => (
            <>
              <button className="rf-button" disabled={!remote.listing} onClick={() => setDialog({ kind: 'folder' })}>
                {t('rf.newFolder')}
              </button>
              <button
                className="rf-button"
                disabled={!picked.length || !local.listing}
                onClick={() => transfer('remote', pathsOf('remote', picked))}
              >
                {t('rf.download')}
              </button>
            </>
          )}
          onOpen={openText}
          onKey={(key, picked) =>
            key === 'remove' ? askRemove(picked) : setDialog({ kind: 'rename', entry: picked[0]! })
          }
          onMenu={showMenu}
          {...drop('remote')}
        />
      </div>
      <TransferList store={store} transfers={mine} />
      {menu && <ContextMenu {...menu} onPicked={() => setMenu(undefined)} onDismiss={() => setMenu(undefined)} />}
      {dialog && (
        <FileDialogs
          store={store}
          tab={tab}
          server={server}
          dialog={dialog}
          at={remote.listing?.path}
          onClose={() => setDialog(undefined)}
          onTransfer={create}
          onChanged={remote.reload}
        />
      )}
    </div>
  )
}

/** 전송이 끝나면 넣은 쪽 폴더를 다시 읽는다. */
function useReloadWhenDone(transfers: Transfer[], reloadLocal: () => void, reloadRemote: () => void) {
  const done = useRef<Set<string>>(undefined)
  useEffect(() => {
    const now = transfers.filter((x) => x.state === 'done')
    const before = done.current
    done.current = new Set(now.map((x) => x.id))
    const fresh = before ? now.filter((x) => !before.has(x.id)) : []
    if (fresh.some((x) => x.direction === 'up')) reloadRemote()
    if (fresh.some((x) => x.direction === 'down')) reloadLocal()
  }, [transfers, reloadLocal, reloadRemote])
}

function ServerTitle({ server, name }: { server: Connection | undefined; name: string }) {
  const { t } = useI18n()
  return (
    <>
      {server?.color && <span className="cn-swatch" style={{ background: server.color }} />}
      <span className="rf-server">{name}</span>
      {server?.production && <span className="cn-prod">{t('ssh.productionShort')}</span>}
    </>
  )
}
