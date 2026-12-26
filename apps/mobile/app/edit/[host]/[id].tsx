import { useLocalSearchParams } from 'expo-router'
import { useMemo } from 'react'
import { RequestFailed } from '../../../src/connection/api'
import { useConnection } from '../../../src/connection/provider'
import { editKey } from '../../../src/state/device-drafts'
import { dirOf } from '../../../src/state/files'
import { findWorktree } from '../../../src/state/views'
import { FileEditor, type EditSource } from '../../../src/ui/file-editor'
import { openChanges } from '../../../src/ui/parts'
import { fileProblem, useFiles } from '../../../src/ui/use-files'

/** Edits a text file in a worktree. */
export default function Edit() {
  const { host, id, path } = useLocalSearchParams<{ host: string; id: string; path: string }>()
  const { lists } = useConnection()
  const files = useFiles(host, id)
  const source = useMemo<EditSource | undefined>(
    () =>
      files && {
        read: files.read,
        write: files.write,
        problem: fileProblem,
        gone: (e) => e instanceof RequestFailed && e.reason === 'refused',
      },
    [files],
  )
  const place = findWorktree(lists, host, id)
  const hostName = lists.hosts?.find((h) => h.id === host)?.name
  return (
    <FileEditor
      key={`${host}/${id}/${path}`}
      source={source}
      draftKey={editKey(host, id, path)}
      path={path}
      subtitle={[hostName, place?.worktree.branch, dirOf(path)].filter(Boolean).join(' · ')}
      onChanges={() => openChanges(host, id)}
    />
  )
}
